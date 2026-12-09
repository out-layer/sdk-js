/**
 * Setting up a wallet contract: the agent opens a setup, its owner finishes
 * it on the site and leaves the owner's signature the agent's key comes from,
 * sealed to the setup's one-time key, and the agent collects it.
 *
 * The API carries the sealed signature and could be anyone's: whoever knows
 * the one-time public key can seal to it. So the agent takes nothing on the
 * API's word. It verifies the owner's NEP-413 signature over the message it
 * builds itself, reads through its own NEAR RPC that the key that made it is
 * a full-access key of the owner, derives its key from the signature, and
 * takes the account only when it is one this owner's setup can make (the `0s`
 * address of the hashes of the agent's key and of the TEE's key the keystore
 * stated, the owner's account, or an account under it) and the chain shows it
 * holds that pair of hashes.
 */

import { NETWORK_BASE_URLS, type Network, resolveNetwork } from '../http.js';
import {
  AGENT_KEY_SEALED_LEN,
  openAgentKey,
  recipientKeyHash,
  recipientKeyPair,
} from './agentSeal.js';
import {
  INSPECT,
  base58Bytes,
  base58Encode,
  base64Bytes,
  base64Encode,
  hexBytes,
  toHex,
} from './bytes.js';
import { WALLET_CONTRACT_CODE_HASH_HEX, deterministicAccount } from './deterministic.js';
import { CustodyError } from './errors.js';
import { AgentKey, agentKeyRequest, agentKeySeed } from './keys.js';
import { verifyNep413 } from './nep413.js';
import { accountBuild, isFullAccessKey, walletContractPair } from './rpc.js';
import { KEYSTORE_DAO_IDS, NEAR_RPC_URLS, verifyTeeKey } from './teeKey.js';

/** What a setup's sealed agent key holds: the owner's signature and the key that made it. */
export interface OwnerSignature {
  /** The owner's NEP-413 signature of the agent key's message, 64 bytes. */
  signature: Uint8Array;
  /** The Ed25519 public key that made it, `ed25519:<base58>`. */
  publicKey: string;
}

/** What {@link SetupKey.exportSecret} writes ahead of the secret's hex. */
export const SETUP_KEY_SECRET_PREFIX = 'outlayer-setup-key-v1:';

/**
 * The agent's one-time X-Wing key of a setup. The owner's page seals the
 * owner's signature to it; only this key opens what was sealed. The secret is
 * in a field no property listing, `JSON.stringify` or `console.log` reaches;
 * {@link SetupKey.exportSecret} is the one way out, for an agent that does not
 * live until its owner finishes. {@link SetupKey.destroy} it once the agent's
 * key is stored.
 */
export class SetupKey {
  /** The public key, 1216 bytes in base64: what a setup is opened with. */
  readonly publicKey: string;
  /** SHA3-256 of the public key, in hex: what the setup link carries as `to`. */
  readonly hash: string;
  #secret: Uint8Array | null;

  private constructor(secret: Uint8Array) {
    const pair = recipientKeyPair(secret);
    this.#secret = secret;
    this.publicKey = base64Encode(pair.publicKey);
    this.hash = toHex(recipientKeyHash(pair.publicKey));
    if (pair.secretKey !== secret) pair.secretKey.fill(0);
  }

  static generate(): SetupKey {
    return new SetupKey(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  }

  /**
   * The secret, as text to keep until the setup is collected:
   * `outlayer-setup-key-v1:` and 32 bytes in lowercase hex. Whoever reads it
   * opens what the owner's page sealed to this key, which is the owner's
   * signature the agent's key comes from: keep it as the agent's seed is
   * kept (a file of mode 600, outside any repository, never in a log), and
   * delete it once {@link collectSetup} returned and the seed is stored. It
   * opens this one setup only, and nothing once the setup was collected or
   * has expired. Throws once the key was destroyed.
   */
  exportSecret(): string {
    if (!this.#secret) {
      throw new CustodyError('this one-time key was destroyed: there is nothing to export');
    }
    return SETUP_KEY_SECRET_PREFIX + toHex(this.#secret);
  }

  /**
   * The key {@link SetupKey.exportSecret} wrote, made again: what
   * {@link collectSetup} and {@link dropSealedKey} take. Its `hash` is the
   * `to` of the setup's link. Throws on any other text.
   */
  static importSecret(saved: string): SetupKey {
    const hex =
      typeof saved === 'string' && saved.startsWith(SETUP_KEY_SECRET_PREFIX)
        ? saved.slice(SETUP_KEY_SECRET_PREFIX.length)
        : null;
    if (hex === null || !/^[0-9a-f]{64}$/.test(hex)) {
      throw new CustodyError(
        `this is not a saved one-time key of a setup: \`${SETUP_KEY_SECRET_PREFIX}\` and 32 bytes in lowercase hex, as exportSecret() wrote it`,
      );
    }
    return new SetupKey(hexBytes(hex) as Uint8Array);
  }

  /** The public parts: what `JSON.stringify` writes of a key. */
  toJSON(): { publicKey: string; hash: string } {
    return { publicKey: this.publicKey, hash: this.hash };
  }

  [INSPECT](): string {
    return `SetupKey { hash: '${this.hash}' }`;
  }

  /**
   * Wipes the secret. After it nothing sealed to this key opens: call it once
   * the agent's key is stored and the sealed key is dropped.
   */
  destroy(): void {
    this.#secret?.fill(0);
    this.#secret = null;
  }

  /**
   * The owner's signature and its public key, from what the owner's page
   * sealed for the wallet `walletId`. Opening checks nothing of the
   * signature: {@link collectSetup} does.
   */
  async open(sealedBase64: string, walletId: string): Promise<OwnerSignature> {
    if (!this.#secret) {
      throw new CustodyError('this one-time key was destroyed: it opens nothing');
    }
    const sealed = base64Bytes(sealedBase64, AGENT_KEY_SEALED_LEN);
    if (!sealed) {
      throw new CustodyError(
        `this is not a sealed owner's signature: ${AGENT_KEY_SEALED_LEN} bytes in base64 with padding`,
      );
    }
    const opened = await openAgentKey(this.#secret, walletId, sealed);
    if (!opened) {
      throw new CustodyError(
        'the sealed agent key does not open: it is not a seal of this format, or it was sealed to another key or for another wallet',
      );
    }
    return {
      signature: opened.signature,
      publicKey: `ed25519:${base58Encode(opened.publicKey)}`,
    };
  }
}

/** A setup the agent opened: what it hands to its owner, and how it collects the result. */
export interface OpenedSetup {
  /** The page the owner opens. */
  url: string;
  token: string;
  expiresAt: string;
  /** The one-time key the owner's signature is sealed to: kept, or saved with `exportSecret()`, until collected. */
  key: SetupKey;
}

interface SetupOptions {
  /** The wallet's API key (`wk_…`). */
  apiKey: string;
  /**
   * The API, the keystore DAO and the RPC below follow it. Without it,
   * `OUTLAYER_NETWORK` from the environment, and `mainnet` when that is unset.
   */
  network?: Network;
  /** The network's API (`https://api.outlayer.ai` on mainnet) by default. */
  baseUrl?: string;
  /** `https://app.outlayer.ai` by default. */
  appUrl?: string;
  /**
   * The wallet contract builds a `0s` account may run, by code hash in hex:
   * the published build by default. A build the keystore DAO approves later
   * is added here.
   */
  walletContractBuilds?: string[];
  /**
   * The keystore DAO whose approved keystores state the TEE's key:
   * `dao.outlayer.near` on mainnet, `dao.outlayer.testnet` on testnet.
   */
  keystoreDaoId?: string;
  /** A NEAR RPC of the network, the DAO is read through: FastNEAR's by default. */
  rpcUrl?: string;
  fetch?: typeof fetch;
}

/** What {@link collectSetup} takes beside the setup's options. */
interface CollectOptions extends SetupOptions {
  /**
   * The wallet's owner account, as the agent knows it from its operator or
   * its configuration, never from an API answer (`exit_owner` and every other
   * owner name the API returns are no source for it). The owner's signature,
   * the TEE's key and the account are taken only for this owner.
   */
  owner: string;
  /**
   * The agent's OutLayer wallet id: `wallet_id` of `GET /wallet/v1/address`
   * (`client.getAddress('near')`) under the wallet's own key. For the wallet
   * an owner created through `OutlayerClient.createExitLink()`, that key
   * is the link's `api_key`, and the address answers once the owner has
   * finished the link (401 before). Never from an answer about the setup: the
   * setup, the owner's signature and the TEE's key are taken only for this
   * wallet.
   */
  walletId: string;
  /**
   * Where the agent keeps what was collected: called once everything is
   * verified, with the account, the key, the seed and the hash of the TEE's
   * key. Store the seed, read it back, and return; a failure here leaves the
   * sealed key with the API, to be collected again. Once it returns, the API
   * is told to drop the sealed key and the one-time key is destroyed. Without
   * it nothing is dropped: the agent stores the seed itself and then calls
   * {@link dropSealedKey}.
   */
  store?: (collected: StoredSetup) => void | Promise<void>;
}

/** What the agent stores of a setup: what `store` of {@link collectSetup} is called with. */
export interface StoredSetup {
  /** The wallet contract's account. */
  account: string;
  key: AgentKey;
  /**
   * The agent's secret, raw: the 32-byte seed of `key`. Whoever reads these
   * bytes holds the agent's key; they go to the agent's secret store and
   * nowhere else, never into a log or an error.
   */
  seed: Uint8Array;
  /** The hash of the TEE's key of the pair, in hex: `teeKeyHash` of {@link WalletContract}. */
  teeKeyHash: string;
}

/** What {@link collectSetup} returns once the owner has finished. */
export interface CollectedSetup extends StoredSetup {
  /**
   * Whether the API was told to drop the sealed key and answered. `false`
   * without `store`, and when the call failed after `store` returned: the
   * seed is stored either way, and {@link dropSealedKey} drops the sealed key.
   */
  sealedKeyDropped: boolean;
  /** Why the sealed key was not dropped, when the call was made and failed. */
  dropError?: unknown;
}

async function setupCall(
  options: SetupOptions,
  method: 'GET' | 'POST',
  body?: unknown,
  path = '/wallet/v1/contract/setup',
): Promise<Record<string, unknown>> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const baseUrl = (options.baseUrl ?? NETWORK_BASE_URLS[resolveNetwork(options.network)]).replace(
    /\/+$/,
    '',
  );
  const response = await doFetch(`${baseUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${options.apiKey}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new CustodyError(
      typeof answer.message === 'string' ? answer.message : response.statusText,
      typeof answer.error === 'string' ? answer.error : undefined,
      response.status,
    );
  }
  return answer;
}

/**
 * Open the setup of a wallet contract for the wallet of `apiKey`. Give `url`
 * to the wallet's owner; keep `key` until {@link collectSetup} returns the
 * agent's key: in memory, or, for an agent that does not live that long,
 * saved with `key.exportSecret()` and made again with
 * {@link SetupKey.importSecret}. Opening again replaces the setup.
 */
export async function openSetup(options: SetupOptions): Promise<OpenedSetup> {
  const key = SetupKey.generate();
  const answer = await setupCall(options, 'POST', { recipient_public_key: key.publicKey });
  const { token, expires_at } = answer;
  // The token goes into the link the owner opens: a token of any other form
  // could carry a second `to`, the hash of a key of the API's own.
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) {
    throw new CustodyError(
      "the API's answer carries no setup token (32 bytes in lowercase hex): no link was made",
    );
  }
  if (typeof expires_at !== 'string') {
    throw new CustodyError("the API's answer does not say when the setup expires");
  }
  const appUrl = (options.appUrl ?? 'https://app.outlayer.ai').replace(/\/+$/, '');
  return {
    // In the fragment: the browser sends it to no server, so the token reaches
    // no log, proxy or link preview. `to` is the hash of the key the page
    // seals the agent's key to: it reaches the page from the agent, never
    // from the API, and the page seals only to a key that hashes to it. It
    // stands first, ahead of anything the API supplied.
    url: `${appUrl}/wallet/custody#to=${key.hash}&setup=${token}`,
    token,
    expiresAt: expires_at,
    key,
  };
}

/**
 * Tell the API to drop the sealed key of the wallet's finished setup. Call it
 * once the agent's seed is stored and read back: after it only the owner can
 * derive the key again, by signing again. `key`, when given, is destroyed
 * once the API has answered. Calling it again answers the same.
 */
export async function dropSealedKey(options: SetupOptions, key?: SetupKey): Promise<void> {
  await setupCall(options, 'POST', undefined, '/wallet/v1/contract/setup/collected');
  key?.destroy();
}

/**
 * What the owner left: the wallet contract's account and the agent's key,
 * with the hash of the TEE's key of the pair for {@link WalletContract}.
 * `null` while the owner has not finished.
 *
 * Nothing of it is taken from the API. The owner's signature has to verify
 * (NEP-413) over the agent key's message for `owner` and the wallet, by a key
 * the NEAR RPC shows as a full-access key of `owner`; the agent's key is
 * derived from it here, as the owner's page derives it; the hash of the TEE's
 * key has to come with the statement of a keystore the DAO approves, for
 * `owner`, this wallet, this standard and an accepted root; and the account
 * has to be the `0s` address of the two hashes on an accepted build, `owner`
 * itself, or an account under `owner` (`….<owner>`), and answer on chain with
 * exactly that pair of hashes. Any other account is refused whatever it
 * answers: anyone can deploy a contract whose `w_public_key` returns a pair.
 * `owner`'s own accounts are the owner's to keep: what else runs there, and
 * which keys it holds, is trusted with the owner.
 *
 * `seed` is the agent's secret: store it where the agent keeps its secrets,
 * outside OutLayer, and make the key again with `AgentKey.fromSeed(seed)`.
 * The sealed key stays with the API until the agent says it has the seed:
 * give `store` and the API is told to drop it once `store` has returned
 * (`sealedKeyDropped` says whether it answered; a failure there loses
 * nothing and is retried with {@link dropSealedKey}), or store the seed
 * yourself and call {@link dropSealedKey}. After the drop only the owner can
 * derive the key again. A setup whose sealed key was dropped is refused.
 */
export async function collectSetup(
  options: CollectOptions,
  key: SetupKey,
): Promise<CollectedSetup | null> {
  const answer = await setupCall(options, 'GET');
  if (answer.done !== true) return null;
  const owner = options.owner;
  if (typeof owner !== 'string' || owner === '') {
    throw new CustodyError("`owner` is the wallet's owner account: the agent's key is held to it");
  }
  const walletId = options.walletId;
  if (typeof walletId !== 'string' || walletId === '') {
    throw new CustodyError(
      "`walletId` is the agent's OutLayer wallet id, as `GET /wallet/v1/address` answers it: the setup is held to it",
    );
  }
  if (answer.wallet_id !== walletId) {
    throw new CustodyError(
      `the setup is of the wallet ${JSON.stringify(answer.wallet_id)}, not of this agent's wallet ${walletId}`,
    );
  }
  if (typeof answer.sealed_agent_key !== 'string') {
    throw new CustodyError(
      "the setup was collected and its sealed key is gone: the agent's key is the seed stored then, or the agent opens a new setup for its owner",
    );
  }
  const network = resolveNetwork(options.network);
  const chain = {
    rpcUrl: options.rpcUrl ?? NEAR_RPC_URLS[network],
    ...(options.fetch ? { fetch: options.fetch } : {}),
  };

  // The owner's signature, over the message the agent builds itself.
  const signed = await key.open(answer.sealed_agent_key, walletId);
  const request = agentKeyRequest(owner, walletId);
  const signerKey = base58Bytes(signed.publicKey.slice('ed25519:'.length)) ?? new Uint8Array();
  if (!(await verifyNep413(signerKey, signed.signature, request))) {
    throw new CustodyError(
      `the owner's signature in the setup is not a signature of the agent key's message for ${owner}'s wallet ${walletId}`,
    );
  }
  if (!(await isFullAccessKey(chain, owner, signed.publicKey))) {
    throw new CustodyError(
      `the owner's signature in the setup was made with ${signed.publicKey}, which is not a full-access key of ${owner}`,
    );
  }
  const seed = agentKeySeed(signed.signature, owner, walletId);
  // the signature is the key's material: the seed is all that is kept of it
  signed.signature.fill(0);
  const agentKey = AgentKey.fromSeed(seed);
  if (agentKey.publicKey !== answer.agent_public_key) {
    throw new CustodyError(
      "the key the owner's signature makes is not the agent's key the API recorded",
    );
  }

  const teeKeyHash = await verifyTeeKey(
    await setupCall(options, 'GET', undefined, '/wallet/v1/contract/key'),
    {
      owner,
      walletId,
      keystoreDaoId: options.keystoreDaoId ?? KEYSTORE_DAO_IDS[network],
      ...chain,
    },
  );

  // The account is one this owner's setup can make: the 0s address of the
  // hashes of the agent's key and of this wallet's TEE key on an accepted
  // build (the address commits to the build and the pair, so nothing else
  // runs there), the owner's own account, or an account under it. The API
  // names the account, and a contract anyone deployed can answer with this
  // pair.
  const account = answer.account_id;
  if (typeof account !== 'string') {
    throw new CustodyError('the setup names no account for the wallet contract');
  }
  const builds = options.walletContractBuilds ?? [WALLET_CONTRACT_CODE_HASH_HEX];
  if (!builds.every((build) => /^[0-9a-f]{64}$/.test(build))) {
    throw new CustodyError('`walletContractBuilds` are code hashes: 32 bytes in lowercase hex');
  }
  if (/^0s[0-9a-f]{40}$/.test(account)) {
    if (
      !builds.some((build) => account === deterministicAccount(agentKey.keyHash, teeKeyHash, build))
    ) {
      throw new CustodyError(
        `${account} is not the wallet contract of the agent's key and this wallet's TEE key on the builds ${builds.join(', ')}`,
      );
    }
  } else if (account !== owner && !account.endsWith(`.${owner}`)) {
    throw new CustodyError(
      `${account} is not the 0s address of the agent's key and this wallet's TEE key, ${owner}, or an account under ${owner}; it was not taken`,
    );
  }
  // It runs one of the builds, read from the chain: a named account can run
  // any contract that answers `w_public_key` with this pair.
  const build = await accountBuild(chain, account);
  if (build === null || !builds.includes(build)) {
    throw new CustodyError(
      build === null
        ? `${account} runs no wallet contract on chain`
        : `${account} runs the build ${build}, not one of ${builds.join(', ')}; it was not taken`,
    );
  }
  // And it holds exactly this pair of hashes, read from the chain.
  const pair = await walletContractPair(chain, account);
  if (pair !== agentKey.keyHash + teeKeyHash) {
    throw new CustodyError(
      pair === null
        ? `${account} runs no wallet contract on chain`
        : `${account} holds another pair of key hashes on chain than those of the agent's key and this wallet's TEE key`,
    );
  }
  const stored: StoredSetup = { account, key: agentKey, seed, teeKeyHash };
  if (!options.store) return { ...stored, sealedKeyDropped: false };
  await options.store(stored);
  // The seed is stored: a drop that fails now loses nothing, and is not a
  // reason to return without the key.
  try {
    await dropSealedKey(options, key);
  } catch (dropError) {
    return { ...stored, sealedKeyDropped: false, dropError };
  }
  return { ...stored, sealedKeyDropped: true };
}
