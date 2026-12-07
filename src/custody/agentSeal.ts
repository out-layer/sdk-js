/**
 * The seal of an agent's key on its way from the owner's page to the agent.
 *
 * What is sealed is the owner's NEP-413 signature the agent's key comes from
 * and the Ed25519 public key that made it. The agent makes a one-time X-Wing
 * key (draft-connolly-cfrg-xwing-kem: ML-KEM-768 with X25519) and gives its
 * public key to the setup; the owner's page seals to it:
 *
 *   0x04 ‖ X-Wing ciphertext (1120) ‖ AES-256-GCM(signature (64) ‖ key (32)) ‖ tag (16)
 *
 * 1233 bytes. The AES key is HKDF-SHA256 of the X-Wing shared secret, with no
 * salt and the info `outlayer-custody-agent-seal-v1:` ‖ wallet id; the nonce
 * is 12 zero bytes, since a shared secret seals one message; the associated
 * data is `0x04 ‖ "outlayer:wallet-contract:agent-key:" ‖ wallet id`, so a
 * seal opens for the wallet it was made for and as nothing else. Held to
 * custody-core's vectors/seal.json.
 */

import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { ml_kem768_x25519 as xwing } from '@noble/post-quantum/hybrid.js';
import { concat, utf8 } from './bytes.js';

/** The first byte of a sealed agent key. */
export const AGENT_KEY_SEALED_FORMAT = 0x04;
/** Length of the agent's one-time X-Wing public key. */
export const RECIPIENT_KEY_LEN = 1216;
/** Length of the X-Wing ciphertext in a seal. */
const CIPHERTEXT_LEN = 1120;
/** The owner's signature and the public key that made it. */
const OPENED_LEN = 64 + 32;
/** Length of a sealed agent key. */
export const AGENT_KEY_SEALED_LEN = 1 + CIPHERTEXT_LEN + OPENED_LEN + 16;

/** The one-time X-Wing key pair of the 32-byte secret `secret`. */
export function recipientKeyPair(secret: Uint8Array): {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
} {
  return xwing.keygen(secret);
}

/** SHA3-256 of a one-time public key: what a setup link carries as `to`. */
export function recipientKeyHash(recipientPublicKey: Uint8Array): Uint8Array {
  return sha3_256(recipientPublicKey);
}

const aad = (walletId: string) =>
  concat(
    Uint8Array.of(AGENT_KEY_SEALED_FORMAT),
    utf8(`outlayer:wallet-contract:agent-key:${walletId}`),
  );

/** The AES key of a seal, from the X-Wing shared secret; `shared` is wiped. */
async function cipher(shared: Uint8Array, walletId: string, use: 'encrypt' | 'decrypt') {
  const key = hkdf(
    sha256,
    shared,
    undefined,
    utf8(`outlayer-custody-agent-seal-v1:${walletId}`),
    32,
  );
  shared.fill(0);
  try {
    return await globalThis.crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, [
      use,
    ]);
  } finally {
    key.fill(0);
  }
}

/**
 * The seal of `opened` to `recipientPublicKey` for the wallet `walletId`,
 * under the 64 bytes `randomness` of the encapsulation. A vector is
 * reproduced with it; {@link sealAgentKey} is the one a page calls. Not
 * exported from the package.
 */
export async function sealAgentKeyWith(
  recipientPublicKey: Uint8Array,
  walletId: string,
  opened: { signature: Uint8Array; publicKey: Uint8Array },
  randomness: Uint8Array,
): Promise<Uint8Array> {
  if (recipientPublicKey.length !== RECIPIENT_KEY_LEN) {
    throw new Error(`a one-time X-Wing public key is ${RECIPIENT_KEY_LEN} bytes`);
  }
  if (opened.signature.length !== 64 || opened.publicKey.length !== 32) {
    throw new Error('what is sealed is a 64-byte signature and the 32-byte key that made it');
  }
  const { cipherText, sharedSecret } = xwing.encapsulate(recipientPublicKey, randomness);
  const plain = concat(opened.signature, opened.publicKey);
  try {
    const sealed = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: aad(walletId) as BufferSource },
      await cipher(sharedSecret, walletId, 'encrypt'),
      plain as BufferSource,
    );
    return concat(Uint8Array.of(AGENT_KEY_SEALED_FORMAT), cipherText, new Uint8Array(sealed));
  } finally {
    plain.fill(0);
  }
}

/**
 * Seals the owner's `signature` (64 bytes) and the Ed25519 `publicKey`
 * (32 bytes) that made it to the one-time key `recipientPublicKey`, for the
 * wallet `walletId`, with fresh randomness.
 */
export async function sealAgentKey(
  recipientPublicKey: Uint8Array,
  walletId: string,
  opened: { signature: Uint8Array; publicKey: Uint8Array },
): Promise<Uint8Array> {
  const randomness = globalThis.crypto.getRandomValues(new Uint8Array(64));
  try {
    return await sealAgentKeyWith(recipientPublicKey, walletId, opened, randomness);
  } finally {
    randomness.fill(0);
  }
}

/**
 * The owner's signature and its public key from `sealed`, opened with the
 * one-time secret `secret` for the wallet `walletId`; `null` when it is not
 * a seal of this format and length, was sealed to another key or for another
 * wallet, or was changed. A runtime that cannot decrypt at all throws its own
 * error.
 */
export async function openAgentKey(
  secret: Uint8Array,
  walletId: string,
  sealed: Uint8Array,
): Promise<{ signature: Uint8Array; publicKey: Uint8Array } | null> {
  if (sealed.length !== AGENT_KEY_SEALED_LEN || sealed[0] !== AGENT_KEY_SEALED_FORMAT) return null;
  let shared: Uint8Array;
  try {
    // a ciphertext X-Wing refuses (a zero X25519 share) is no seal
    shared = xwing.decapsulate(sealed.slice(1, 1 + CIPHERTEXT_LEN), secret);
  } catch {
    return null;
  }
  const key = await cipher(shared, walletId, 'decrypt');
  let opened: Uint8Array;
  try {
    opened = new Uint8Array(
      await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: aad(walletId) as BufferSource },
        key,
        sealed.slice(1 + CIPHERTEXT_LEN) as BufferSource,
      ),
    );
  } catch (error) {
    // the tag does not verify: another key, another wallet, or changed bytes
    if ((error as { name?: unknown } | null)?.name === 'OperationError') return null;
    throw error;
  }
  const out = { signature: opened.slice(0, 64), publicKey: opened.slice(64) };
  opened.fill(0);
  return out;
}
