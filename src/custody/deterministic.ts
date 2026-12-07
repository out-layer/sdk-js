/**
 * A wallet contract at its deterministic address (NEP-616): `"0s"` + hex of
 * the last 20 bytes of keccak256 of its `StateInit`, which names the published
 * build by its code hash and holds the contract's first state,
 * `State::new(pair)`, where the pair is the hash of the agent's public key and
 * the hash of the TEE's. The address commits to the build and that whole
 * state: the pair, signatures on, no extension. Held to custody-core's
 * vectors/deterministic.json.
 */

import { keccak_256 } from '@noble/hashes/sha3.js';
import { concat, fromHex, le, toHex } from './bytes.js';
import { CustodyError } from './errors.js';

/** The published `wallet-two-key-ml-dsa-65` wallet contract, by its code hash, hex. */
export const WALLET_CONTRACT_CODE_HASH_HEX =
  '643492638ab7a0ff336f28dec2e9cfb03070104365f7f6646ffe32d3730a1076';

/** The two-key contract's default timeout (`State::new`), in seconds. */
const CONTRACT_DEFAULT_TIMEOUT_SECS = 3600n;

/**
 * The Borsh of the contract's `State::new(hash(agent) ‖ hash(tee))`, each
 * hash in hex. One key in both roles is no pair: it throws.
 */
export function stateBytes(agentKeyHash: string, teeKeyHash: string): Uint8Array {
  if (agentKeyHash === teeKeyHash) {
    throw new CustodyError("the agent's key and the TEE's key of a pair are two keys");
  }
  return concat(
    Uint8Array.of(1), // signatures on
    le(0n, 4), // subwallet id
    fromHex(agentKeyHash, 32),
    fromHex(teeKeyHash, 32),
    le(CONTRACT_DEFAULT_TIMEOUT_SECS, 4),
    le(0n, 8), // last_cleaned_at
    le(0n, 4), // old nonces: none
    le(0n, 4), // current nonces: none
    le(0n, 4), // extensions: none
  );
}

/** The Borsh of `StateInit::V1 { code: CodeHash(build), data: { "": state } }`. */
export function stateInitBytes(
  agentKeyHash: string,
  teeKeyHash: string,
  codeHashHex: string = WALLET_CONTRACT_CODE_HASH_HEX,
): Uint8Array {
  const state = stateBytes(agentKeyHash, teeKeyHash);
  return concat(
    Uint8Array.of(0, 0),
    fromHex(codeHashHex, 32),
    le(1n, 4),
    le(0n, 4),
    le(BigInt(state.length), 4),
    state,
  );
}

/** The `0s` account of a fresh wallet contract of the pair `(agent, tee)`, key hashes in hex. */
export function deterministicAccount(
  agentKeyHash: string,
  teeKeyHash: string,
  codeHashHex: string = WALLET_CONTRACT_CODE_HASH_HEX,
): string {
  return `0s${toHex(keccak_256(stateInitBytes(agentKeyHash, teeKeyHash, codeHashHex)).slice(12))}`;
}
