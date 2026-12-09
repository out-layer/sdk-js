/**
 * Ed25519 verification for what the agent takes only under a signature: the
 * owner's NEP-413 signature and the keystore's statements.
 *
 * Strict, the way the enclave verifies the same bytes: the public key and
 * `R` are canonical encodings (RFC 8032, not ZIP-215), `s` is below the group
 * order, and neither the public key nor `R` is a point of small order. A
 * small-order key verifies a fixed signature over every message, so it is no
 * one's key.
 */

import { ed25519 } from '@noble/curves/ed25519.js';

/**
 * Whether `signature` (64 bytes) is the signature of `message` by the Ed25519
 * key `publicKey` (32 bytes). Any other input is `false`.
 */
export function ed25519Verifies(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  try {
    if (ed25519.Point.fromBytes(signature.subarray(0, 32)).isSmallOrder()) return false;
    return ed25519.verify(signature, message, publicKey, { zip215: false });
  } catch {
    return false;
  }
}
