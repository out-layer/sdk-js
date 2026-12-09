/**
 * The agent's ML-DSA-65 key of a wallet contract: where it comes from, the
 * two byte formats it signs, and the check of the TEE's half.
 *
 * A key is ML-DSA-65 (FIPS 204) made from a 32-byte seed. The wallet contract
 * holds the hash of each public key, so a public key travels with every
 * signature and is held to its hash by whoever verifies. Signatures are the
 * pure variant with an empty context, hedged with fresh randomness.
 */

import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  INSPECT,
  base64Bytes,
  base64Encode,
  borshString,
  concat,
  equalBytes,
  fromHex,
  le,
  toHex,
  utf8,
} from './bytes.js';
import { CustodyError } from './errors.js';
import { type RequestMessage, requestHash } from './message.js';

/** The standard of the wallet contract: what its metadata and the keystore's statement name. */
export const WALLET_STANDARD = 'wallet-two-key-ml-dsa-65';

/** Length of an ML-DSA-65 public key. */
export const PUBLIC_KEY_LEN = 1952;
/** Length of an ML-DSA-65 signature. */
export const SIGNATURE_LEN = 3309;

/** What each half of a request to the wallet contract is signed under, by its role. */
const PREFIX = {
  agent: utf8('NEAR_WALLET_TWO_KEY_ML_DSA_65/V1/AGENT'),
  tee: utf8('NEAR_WALLET_TWO_KEY_ML_DSA_65/V1/TEE'),
} as const;
/** What an HTTPS request to the operation routes is signed under. */
const AGENT_REQUEST_DOMAIN = utf8('OUTLAYER_AGENT_REQUEST/V2');
const KEY_HASH_DOMAIN = utf8('near:ml-dsa-65-pubkey-hash:v1');

/**
 * One key's half of a request to the wallet contract: the public key and its
 * signature, each in standard base64 with padding.
 */
export interface Half {
  /** The ML-DSA-65 public key, 1952 bytes. */
  public_key: string;
  /** The ML-DSA-65 signature, 3309 bytes. */
  signature: string;
}

/** The parts of a signed request, as the headers carry them. */
export interface SignedRequestHeaders {
  'x-agent-account': string;
  'x-agent-timestamp': string;
  'x-agent-nonce': string;
  'x-agent-signature': string;
}

/**
 * The hash of an ML-DSA-65 public key: what a wallet contract holds for it.
 * `SHA3-256("near:ml-dsa-65-pubkey-hash:v1" ‖ key)`, the handle NEAR stores
 * for an ML-DSA-65 access key.
 */
export function keyHash(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== PUBLIC_KEY_LEN) {
    throw new CustodyError(`an ML-DSA-65 public key is ${PUBLIC_KEY_LEN} bytes`);
  }
  return sha3_256(concat(KEY_HASH_DOMAIN, publicKey));
}

/** The ML-DSA-65 key pair of a 32-byte seed. Not exported from the package. */
export function keyPair(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  if (seed.length !== 32) throw new CustodyError('an ML-DSA-65 seed is 32 bytes');
  return ml_dsa65.keygen(seed);
}

/**
 * The signature of `bytes` by `secretKey`: hedged with fresh randomness, or
 * with the 32 bytes of `random` when given. A caller passes `random` only to
 * reproduce a vector. Not exported from the package.
 */
export function signBytes(
  secretKey: Uint8Array,
  bytes: Uint8Array,
  random?: Uint8Array,
): Uint8Array {
  return ml_dsa65.sign(bytes, secretKey, random ? { extraEntropy: random } : {});
}

/** Whose half of a request: each role signs under its own prefix. */
export type Role = 'agent' | 'tee';

/**
 * The bytes a half signs in the role `role` for the request of the hash
 * `hash` ({@link requestHash}). Not exported from the package.
 */
export function halfBytes(role: Role, hash: Uint8Array): Uint8Array {
  return concat(PREFIX[role], hash);
}

/**
 * Whether `half` is the half of the role `role` over the request of the hash
 * `hash`, by the key whose hash is `keyHashHex`: its public key hashes to it
 * and its signature verifies under that key. A half in any other shape is not
 * one. Not exported from the package.
 */
export function verifyHalf(role: Role, hash: Uint8Array, half: Half, keyHashHex: string): boolean {
  const expected = fromHex(keyHashHex, 32);
  if (typeof half?.public_key !== 'string' || typeof half?.signature !== 'string') return false;
  const publicKey = base64Bytes(half.public_key, PUBLIC_KEY_LEN);
  const signature = base64Bytes(half.signature, SIGNATURE_LEN);
  if (!publicKey || !signature || !equalBytes(keyHash(publicKey), expected)) return false;
  try {
    return ml_dsa65.verify(signature, halfBytes(role, hash), publicKey);
  } catch {
    return false;
  }
}

/**
 * The agent's ML-DSA-65 key of a wallet contract. The private key stays in
 * this object, in a field no property listing, `JSON.stringify` or
 * `console.log` reaches; nothing here sends it anywhere.
 */
export class AgentKey {
  /** The public key, 1952 bytes in base64: what travels in the agent's half. */
  readonly publicKey: string;
  /** The hash of the public key, in hex: the first half of the contract's pair. */
  readonly keyHash: string;
  readonly #secretKey: Uint8Array;

  private constructor(secretKey: Uint8Array, publicKey: Uint8Array) {
    this.#secretKey = secretKey;
    this.publicKey = base64Encode(publicKey);
    this.keyHash = toHex(keyHash(publicKey));
  }

  /** The public parts: what `JSON.stringify` writes of a key. */
  toJSON(): { publicKey: string; keyHash: string } {
    return { publicKey: this.publicKey, keyHash: this.keyHash };
  }

  [INSPECT](): string {
    return `AgentKey { keyHash: '${this.keyHash}' }`;
  }

  /** From the key's 32-byte seed. */
  static fromSeed(seed: Uint8Array): AgentKey {
    const pair = keyPair(seed);
    return new AgentKey(pair.secretKey, pair.publicKey);
  }

  /**
   * The agent's half over `msg`. Call it only for a request
   * {@link messageIsFor} accepted and, for a swap or a withdrawal to another
   * chain, whose deposit address {@link checkRoute} accepted (1Click's own
   * quote of the address is the operation): this signature is what lets the
   * wallet contract execute it. `WalletContract.relay` makes both checks.
   */
  signHalf(msg: RequestMessage): Half {
    return {
      public_key: this.publicKey,
      signature: base64Encode(signBytes(this.#secretKey, halfBytes('agent', requestHash(msg)))),
    };
  }

  /** The headers of an HTTPS request to the operation routes. */
  signRequest(request: {
    account: string;
    method: string;
    path: string;
    body: string;
    /** Seconds since the Unix epoch. */
    timestamp: number;
    /** 16 bytes; a request is taken once. */
    nonce: Uint8Array;
  }): SignedRequestHeaders {
    return {
      'x-agent-account': request.account,
      'x-agent-timestamp': String(request.timestamp),
      'x-agent-nonce': toHex(request.nonce),
      'x-agent-signature': base64Encode(signBytes(this.#secretKey, agentRequestBytes(request))),
    };
  }
}

/**
 * What the owner's wallet is asked to sign (NEP-413) for the agent's key of
 * the wallet `walletId`. The signature IS the agent's key: ask for it only on
 * the owner's own setup or recovery page.
 */
export function agentKeyRequest(
  owner: string,
  walletId: string,
): {
  message: string;
  recipient: string;
  nonce: Uint8Array;
} {
  return {
    message: `This signature is the key of your OutLayer agent. Sign it only on app.outlayer.ai, when you set up or recover an agent.\nOwner: ${owner}\nWallet: ${walletId}`,
    recipient: 'outlayer-agent-key',
    nonce: concat(utf8('outlayer/agent-key/v2/nonce'), new Uint8Array(5)),
  };
}

/**
 * The 32-byte seed of the agent's key from the owner's signature (64 bytes)
 * over {@link agentKeyRequest}. The owner's wallet makes the same signature
 * again on request, so the key needs no backup.
 */
export function agentKeySeed(signature: Uint8Array, owner: string, walletId: string): Uint8Array {
  if (signature.length !== 64) throw new CustodyError('an Ed25519 signature is 64 bytes');
  return hmac(
    sha256,
    utf8('outlayer/agent-key/v2'),
    concat(signature, utf8(agentKeyRequest(owner, walletId).message)),
  );
}

/** The bytes the agent's key signs for an HTTPS request. */
export function agentRequestBytes(request: {
  account: string;
  method: string;
  path: string;
  body: string;
  timestamp: number;
  nonce: Uint8Array;
}): Uint8Array {
  if (request.nonce.length !== 16) throw new CustodyError('a request nonce is 16 bytes');
  return concat(
    AGENT_REQUEST_DOMAIN,
    borshString(request.account),
    borshString(request.method),
    borshString(request.path),
    sha256(utf8(request.body)),
    le(BigInt(request.timestamp), 8),
    request.nonce,
  );
}

/**
 * Whether `half` is the TEE's half over `msg`: its public key hashes to
 * `teeKeyHash` (hex, the second half of the contract's pair) and its
 * signature verifies under that key. A half in any other shape is not one.
 */
export function verifyTeeHalf(msg: RequestMessage, half: Half, teeKeyHash: string): boolean {
  return verifyHalf('tee', requestHash(msg), half, teeKeyHash);
}
