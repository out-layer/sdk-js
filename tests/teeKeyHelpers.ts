import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { KEY_ROOTS, fromHex, toHex } from '../src/custody.js';
import { base58Encode, base64Bytes, base64Encode } from '../src/custody/bytes.js';
import {
  type Half,
  PUBLIC_KEY_LEN,
  type Role,
  SIGNATURE_LEN,
  halfBytes,
  keyPair,
  signBytes,
} from '../src/custody/keys.js';
import { teeKeyStatement } from '../src/custody/teeKey.js';
import STATEMENT from './fixtures/custody/statement.json';

/** The randomness of the vectors' signatures: FIPS 204's deterministic variant. */
export const DETERMINISTIC = new Uint8Array(32);

/** The seed of the keystore key that signed `statement.json`: a test-only key. */
const KEYSTORE_SEED = '33'.repeat(32);
/** The keystore of the vector, as an answer names it. */
export const KEYSTORE_PUBLIC_KEY = `ed25519:${base58Encode(fromHex(STATEMENT.keystore_public_key, 32))}`;

/** The half of `role` over the request of the hash `hash` by the key of `seedHex`, as custody-core signs a vector. */
export function halfOver(
  role: Role,
  seedHex: string,
  hash: Uint8Array,
  random: Uint8Array = DETERMINISTIC,
): Half {
  const pair = keyPair(fromHex(seedHex, 32));
  return {
    public_key: base64Encode(pair.publicKey),
    signature: base64Encode(signBytes(pair.secretKey, halfBytes(role, hash), random)),
  };
}

/** Whether `half` is a signature of `bytes` under the key it carries. */
export function signedBy(half: Half, bytes: Uint8Array): boolean {
  const publicKey = base64Bytes(half.public_key, PUBLIC_KEY_LEN);
  const signature = base64Bytes(half.signature, SIGNATURE_LEN);
  return !!publicKey && !!signature && ml_dsa65.verify(signature, bytes, publicKey);
}

/** The proof the wallet contract takes: the two halves in its one text form. */
export const proofText = (agent: Half, tee: Half): string =>
  `{"agent":{"public_key":"${agent.public_key}","signature":"${agent.signature}"},"tee":{"public_key":"${tee.public_key}","signature":"${tee.signature}"}}`;

/** The keystore of the vector: the statement it signs for the TEE key hash `teeKeyHash`. */
export async function statedTeeKey(
  teeKeyHash: string,
  owner: string,
  walletId: string,
  generation = 1,
  root: string = KEY_ROOTS[0],
) {
  const scope = `owner:${owner}:${generation}`;
  const pkcs8 = fromHex(`302e020100300506032b657004220420${KEYSTORE_SEED}`, 48);
  const key = await globalThis.crypto.subtle.importKey(
    'pkcs8',
    pkcs8 as BufferSource,
    'Ed25519',
    false,
    ['sign'],
  );
  const statement = new TextEncoder().encode(
    teeKeyStatement(STATEMENT.dao, scope, walletId, root, teeKeyHash),
  );
  const signature = await globalThis.crypto.subtle.sign('Ed25519', key, statement);
  return {
    tee_key_hash: teeKeyHash,
    standard: STATEMENT.standard,
    root,
    scope,
    keystore_public_key: KEYSTORE_PUBLIC_KEY,
    tee_key_signature: toHex(new Uint8Array(signature)),
  };
}

/** The NEAR RPC's answer to a view that returns `value`. */
export function daoAnswers(value: unknown): Response {
  const bytes = Array.from(new TextEncoder().encode(JSON.stringify(value)));
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'x',
      result: { result: bytes, logs: [], block_height: 1 },
    }),
  );
}
