import { inspect } from 'node:util';
import { sha256 } from '@noble/hashes/sha2.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AGENT_KEY_SEALED_FORMAT,
  AGENT_KEY_SEALED_LEN,
  AgentKey,
  CustodyError,
  NEP413_TAG,
  OPERATION_PATH,
  type Operation,
  type OperationState,
  type RequestMessage,
  SETUP_KEY_SECRET_PREFIX,
  SetupKey,
  WALLET_CONTRACT_CODE_HASH_HEX,
  WalletContract,
  agentKeyRequest,
  agentKeySeed,
  agentRequestBytes,
  collectSetup,
  deterministicAccount,
  dropSealedKey,
  encodeRequestMessage,
  fromHex,
  keyHash,
  messageIsFor,
  nep413Hash,
  openAgentKey,
  openSetup,
  recipientKeyHash,
  requestHash,
  sealAgentKey,
  stateBytes,
  stateInitBytes,
  toHex,
  verifyNep413,
  verifyTeeHalf,
} from '../src/custody.js';
import { recipientKeyPair, sealAgentKeyWith } from '../src/custody/agentSeal.js';
import { base58Encode, base64Bytes, base64Encode, concat, utf8 } from '../src/custody/bytes.js';
import { type Half, keyPair, signBytes, verifyHalf } from '../src/custody/keys.js';
import requests from './fixtures/custody/agent_request.json';
import deterministic from './fixtures/custody/deterministic.json';
import keys from './fixtures/custody/keys.json';
import messages from './fixtures/custody/messages.json';
import NEP413 from './fixtures/custody/nep413_agent_key_vector.json';
import proofs from './fixtures/custody/proofs.json';
import SEAL from './fixtures/custody/seal.json';
import STATEMENT from './fixtures/custody/statement.json';
import {
  DETERMINISTIC,
  daoAnswers,
  halfOver,
  proofText,
  signedBy,
  statedTeeKey,
} from './teeKeyHelpers.js';

// The fixtures are the Rust implementation's own vectors
// (`shared-tee-helpers/custody-core/vectors`), copied byte for byte.

const ACCOUNT = 'trader.alice.near';
/** The agent's clock in these tests: a minute after the vectors' requests are dated. */
const NOW_MS = 1_800_000_060_000;
const teeKeyHash = messages.public_key.slice(64);
const sha256Hex = (bytes: Uint8Array) => toHex(sha256(bytes));
const base64 = (text: string, length: number) => base64Bytes(text, length) as Uint8Array;
/** The two halves of the vectors' keys over `msg`, as custody-core signs them. */
const halves = (msg: RequestMessage) => ({
  agent: halfOver('agent', messages.agent_seed, requestHash(msg)),
  tee: halfOver('tee', messages.tee_seed, requestHash(msg)),
});

const agent = () => AgentKey.fromSeed(fromHex(messages.agent_seed, 32));
const message = (name: string) =>
  messages.cases.find((c) => c.name === name)?.message as unknown as RequestMessage;

describe('the request to a wallet contract', () => {
  it('encodes and hashes as the contract does', () => {
    for (const c of messages.cases) {
      const msg = c.message as unknown as RequestMessage;
      expect(toHex(encodeRequestMessage(msg)), c.name).toBe(c.borsh);
      expect(toHex(requestHash(msg)), c.name).toBe(c.hash);
    }
  });

  it('refuses a number that is not one', () => {
    const msg = message('a transfer of NEAR');
    const withAmount = (amount: string): RequestMessage => ({
      ...msg,
      promise: { ...msg.promise, action: { action: 'transfer', amount } },
    });
    for (const amount of [
      '',
      '+5',
      '-5',
      '5.0',
      '0x5',
      '05',
      '340282366920938463463374607431768211456',
    ]) {
      expect(() => encodeRequestMessage(withAmount(amount)), amount).toThrow(CustodyError);
    }
  });

  it('takes the arguments of a call in the one spelling of base64 the contract takes', () => {
    const msg = message('a call');
    const action = msg.promise.action as Extract<
      typeof msg.promise.action,
      { action: 'function_call' }
    >;
    const withArgs = (args: string): RequestMessage => ({
      ...msg,
      promise: { ...msg.promise, action: { ...action, args } },
    });
    expect(() => encodeRequestMessage(withArgs(action.args))).not.toThrow();
    // unpadded, with a line break, url-safe, and with bits set past the last byte
    for (const args of ['e30', 'e30=\n', 'e30_', 'e31=']) {
      expect(() => encodeRequestMessage(withArgs(args)), args).toThrow(CustodyError);
    }
  });
});

describe("the agent's key", () => {
  it('is the key of the vectors', () => {
    const key = agent();
    expect(key.keyHash).toBe(messages.public_key.slice(0, 64));
    expect(key.publicKey).toBe(requests.agent_public_key);
    expect(key.keyHash).toBe(requests.agent_key_hash);
    expect(sha256Hex(base64(key.publicKey, 1952))).toBe(messages.agent_public_key_sha256);
    expect(toHex(keyHash(base64(key.publicKey, 1952)))).toBe(key.keyHash);
    const tee = keyPair(fromHex(messages.tee_seed, 32));
    expect(sha256Hex(tee.publicKey)).toBe(messages.tee_public_key_sha256);
    expect(toHex(keyHash(tee.publicKey))).toBe(teeKeyHash);
  });

  it('signs the same halves as the Rust implementation, given the same randomness', () => {
    for (const c of messages.cases) {
      const msg = c.message as unknown as RequestMessage;
      const { agent: agentHalf, tee } = halves(msg);
      expect(sha256Hex(base64(agentHalf.signature, 3309)), c.name).toBe(c.agent_signature_sha256);
      expect(sha256Hex(base64(tee.signature, 3309)), c.name).toBe(c.tee_signature_sha256);
      expect(sha256Hex(utf8(proofText(agentHalf, tee))), c.name).toBe(c.proof_sha256);
      expect(verifyTeeHalf(msg, tee, teeKeyHash), c.name).toBe(true);
      // the agent's half is not the TEE's
      expect(verifyTeeHalf(msg, agentHalf, teeKeyHash), c.name).toBe(false);
    }
  });

  it('signs its half with fresh randomness, under the key the contract holds the hash of', () => {
    const key = agent();
    const msg = message('a transfer of NEAR');
    const [one, two] = [key.signHalf(msg), key.signHalf(msg)];
    expect(one.public_key).toBe(key.publicKey);
    expect(one.signature).toHaveLength(4412);
    expect(one.signature).not.toBe(two.signature);
    expect(one.signature).not.toBe(halves(msg).agent.signature);
    for (const half of [one, two]) {
      expect(verifyHalf('agent', requestHash(msg), half, key.keyHash)).toBe(true);
      // a half is of its role and of its request
      expect(verifyHalf('tee', requestHash(msg), half, key.keyHash)).toBe(false);
      expect(verifyHalf('agent', requestHash(message('a call')), half, key.keyHash)).toBe(false);
    }
  });

  it('signs an HTTPS request as the Rust implementation does', () => {
    const key = agent();
    const { secretKey } = keyPair(fromHex(requests.agent_seed, 32));
    for (const c of requests.cases) {
      const request = {
        account: c.wallet_contract,
        method: c.method,
        path: c.path,
        body: c.body,
        timestamp: c.timestamp,
        nonce: fromHex(c.nonce, 16),
      };
      const bytes = agentRequestBytes(request);
      expect(toHex(bytes)).toBe(c.signed_bytes);
      const pinned = signBytes(secretKey, bytes, DETERMINISTIC);
      expect(base64Encode(pinned)).toBe(c.signature);
      expect(sha256Hex(pinned)).toBe(c.signature_sha256);

      const headers = key.signRequest(request);
      expect(headers['x-agent-signature']).toHaveLength(4412);
      expect(headers['x-agent-signature']).not.toBe(c.signature);
      expect(
        signedBy({ public_key: key.publicKey, signature: headers['x-agent-signature'] }, bytes),
      ).toBe(true);
      expect(headers['x-agent-account']).toBe(c.wallet_contract);
      expect(headers['x-agent-timestamp']).toBe(String(c.timestamp));
      expect(headers['x-agent-nonce']).toBe(c.nonce);
    }
  });

  it('takes a seed of 32 bytes and no other', () => {
    expect(() => AgentKey.fromSeed(new Uint8Array(31))).toThrow(CustodyError);
    expect(() => AgentKey.fromSeed(new Uint8Array(64))).toThrow(CustodyError);
  });
});

describe('a half of a request', () => {
  // proofs.json: every way two halves are and are not a proof for the pair
  // on chain. The contract takes the proof's one text form; the SDK holds
  // each half it reads to the same rule.
  const [agentHash, teeHash] = [proofs.public_key.slice(0, 64), proofs.public_key.slice(64)];
  const hashes = { hash: fromHex(proofs.hash, 32), other_hash: fromHex(proofs.other_hash, 32) };
  type Spec = { key: string; prefix: string; hash: string; zeros: boolean };
  const prefixes = {
    agent: utf8(proofs.agent_prefix),
    tee: utf8(proofs.tee_prefix),
    none: new Uint8Array(),
  };
  const built = (spec: Spec): Half => {
    const pair = keyPair(fromHex(proofs.seeds[spec.key as keyof typeof proofs.seeds], 32));
    const signed = concat(
      prefixes[spec.prefix as keyof typeof prefixes],
      hashes[spec.hash as keyof typeof hashes],
    );
    return {
      public_key: base64Encode(pair.publicKey),
      signature: base64Encode(
        spec.zeros ? new Uint8Array(3309) : signBytes(pair.secretKey, signed, DETERMINISTIC),
      ),
    };
  };

  it("is custody-core's, case by case", () => {
    expect(proofs.built).toHaveLength(14);
    for (const c of proofs.built) {
      const [agentHalf, tee] = [built(c.agent), built(c.tee)];
      const proof = proofText(agentHalf, tee);
      expect(proof, c.name).toHaveLength(proofs.proof_len);
      expect(sha256Hex(utf8(proof)), c.name).toBe(c.proof_sha256);
      expect(
        verifyHalf('agent', hashes.hash, agentHalf, agentHash) &&
          verifyHalf('tee', hashes.hash, tee, teeHash),
        c.name,
      ).toBe(c.valid);
    }
  });

  it('is two strings in base64 with padding, of the two lengths, and nothing else', () => {
    const valid = proofs.texts.find((t) => t.valid);
    const { agent: agentHalf, tee } = JSON.parse(valid?.proof ?? '') as { agent: Half; tee: Half };
    expect(verifyHalf('agent', hashes.hash, agentHalf, agentHash)).toBe(true);
    expect(verifyHalf('tee', hashes.hash, tee, teeHash)).toBe(true);
    const urlSafe = (text: string) => text.replace(/\+/g, '-').replace(/\//g, '_');
    for (const [name, half] of [
      ['a key with no padding', { ...tee, public_key: tee.public_key.replace(/=+$/, '') }],
      ['a key in the url-safe alphabet', { ...tee, public_key: urlSafe(tee.public_key) }],
      ['a signature in the url-safe alphabet', { ...tee, signature: urlSafe(tee.signature) }],
      ['a signature with a space', { ...tee, signature: `${tee.signature} ` }],
      ['a signature cut short', { ...tee, signature: tee.signature.slice(4) }],
      ['a signature in hex', { ...tee, signature: toHex(base64(tee.signature, 3309)) }],
      ['a key as an array', { ...tee, public_key: Array.from(base64(tee.public_key, 1952)) }],
      ['no signature', { public_key: tee.public_key }],
      ['a string', tee.signature],
      ['nothing', null],
    ] as [string, unknown][]) {
      expect(verifyHalf('tee', hashes.hash, half as Half, teeHash), name).toBe(false);
    }
    // the url-safe cases differ from the half that verifies
    expect(urlSafe(tee.public_key)).not.toBe(tee.public_key);
    expect(urlSafe(tee.signature)).not.toBe(tee.signature);
  });
});

describe("the agent's key from the owner's signature", () => {
  it('asks for the signature the Rust implementation derives from', () => {
    const request = agentKeyRequest(keys.owner, keys.wallet_id);
    expect(request.message).toBe(keys.agent.nep413_message);
    expect(request.recipient).toBe(keys.agent.nep413_recipient);
    expect(toHex(request.nonce)).toBe(keys.agent.nep413_nonce);
  });

  it('derives the same key', () => {
    const seed = agentKeySeed(fromHex(keys.agent.signature, 64), keys.owner, keys.wallet_id);
    expect(toHex(seed)).toBe(keys.agent.seed);
    const key = AgentKey.fromSeed(seed);
    expect(key.keyHash).toBe(keys.agent.key_hash);
    expect(sha256Hex(base64(key.publicKey, 1952))).toBe(keys.agent.public_key_sha256);
  });

  it("makes the TEE's key of the vectors from its seed", () => {
    const tee = keyPair(fromHex(keys.tee.seed, 32));
    expect(toHex(keyHash(tee.publicKey))).toBe(keys.tee.key_hash);
    expect(sha256Hex(tee.publicKey)).toBe(keys.tee.public_key_sha256);
  });
});

describe('the request is the operation that was asked for', () => {
  const cases: [string, Operation][] = [
    [
      'a transfer of NEAR',
      { kind: 'transfer', to: 'bob.near', amount: '1000000000000000000000000' },
    ],
    [
      'a call',
      {
        kind: 'call',
        to: 'app.near',
        method: 'do_it',
        args_base64: btoa('{"x":1}'),
        gas: '30000000000000',
        deposit: '1',
      },
    ],
    [
      'a transfer inside NEAR Intents',
      { kind: 'intents_transfer', to: '0'.repeat(64), token: 'nep141:wrap.near', amount: '5000' },
    ],
    [
      'a withdrawal from NEAR Intents to NEAR',
      { kind: 'withdraw', to: 'bob.near', token: 'nep141:usdt.tether-token.near', amount: '7' },
    ],
  ];

  it('accepts the request built for it', () => {
    for (const [name, op] of cases)
      expect(messageIsFor(message(name), op, ACCOUNT, 'mainnet', NOW_MS), name).toBe(true);
  });

  it('accepts no request built for another operation', () => {
    for (const [name] of cases) {
      for (const [other, op] of cases) {
        if (other !== name)
          expect(
            messageIsFor(message(name), op, ACCOUNT, 'mainnet', NOW_MS),
            `${name} / ${other}`,
          ).toBe(false);
      }
    }
  });

  it('refuses a request that differs in one field', () => {
    const transfer = message('a transfer of NEAR');
    const op = cases[0][1];
    expect(
      messageIsFor({ ...transfer, signer_id: 'other.alice.near' }, op, ACCOUNT, 'mainnet', NOW_MS),
    ).toBe(false);
    expect(
      messageIsFor(transfer, { ...op, amount: '1' } as Operation, ACCOUNT, 'mainnet', NOW_MS),
    ).toBe(false);
    expect(
      messageIsFor(
        transfer,
        { ...op, to: 'mallory.near' } as Operation,
        ACCOUNT,
        'mainnet',
        NOW_MS,
      ),
    ).toBe(false);

    const intents = message('a transfer inside NEAR Intents');
    const intentsOp = cases[2][1];
    expect(
      messageIsFor(
        intents,
        { ...intentsOp, token: 'nep141:usdc.near' } as Operation,
        ACCOUNT,
        'mainnet',
        NOW_MS,
      ),
    ).toBe(false);
    const elsewhere: RequestMessage = {
      ...intents,
      promise: { ...intents.promise, receiver_id: 'fake-intents.near' },
    };
    expect(messageIsFor(elsewhere, intentsOp, ACCOUNT, 'mainnet', NOW_MS)).toBe(false);
  });

  it('refuses a request for another chain, from the future, or past its time', () => {
    const transfer = message('a transfer of NEAR');
    const op = cases[0][1];
    const created = 1_800_000_000_123;
    expect(messageIsFor(transfer, op, ACCOUNT, 'mainnet', NOW_MS)).toBe(true);
    expect(messageIsFor(transfer, op, ACCOUNT, 'testnet', NOW_MS)).toBe(false);
    expect(messageIsFor({ ...transfer, chain_id: 'testnet' }, op, ACCOUNT, 'testnet', NOW_MS)).toBe(
      true,
    );
    // the agent's clock at the request's own millisecond, and just before the timeout
    expect(messageIsFor(transfer, op, ACCOUNT, 'mainnet', created + 1)).toBe(true);
    expect(messageIsFor(transfer, op, ACCOUNT, 'mainnet', created + 599_000)).toBe(true);
    // dated ahead of the agent's clock: a half over it could be held for later
    expect(messageIsFor(transfer, op, ACCOUNT, 'mainnet', created - 1)).toBe(false);
    const nextYear = { ...transfer, created_at_ns: '1831536000000000000' };
    expect(messageIsFor(nextYear, op, ACCOUNT, 'mainnet', NOW_MS)).toBe(false);
    // past the ten minutes the wallet contract takes it for
    expect(messageIsFor(transfer, op, ACCOUNT, 'mainnet', created + 600_001)).toBe(false);
    // a date that is not a decimal number of nanoseconds
    for (const created_at_ns of [
      '',
      '-1',
      '1.8e18',
      ' 1800000000123456789',
      '01800000000123456789',
    ]) {
      expect(messageIsFor({ ...transfer, created_at_ns }, op, ACCOUNT, 'mainnet', NOW_MS)).toBe(
        false,
      );
    }
    expect(
      messageIsFor(
        { ...transfer, created_at_ns: 1800000000 as unknown as string },
        op,
        ACCOUNT,
        'mainnet',
        NOW_MS,
      ),
    ).toBe(false);
  });

  it("holds a move on NEAR Intents to the enclave's own gas", () => {
    const withGas = (name: string, gas: string): RequestMessage => {
      const msg = message(name);
      return { ...msg, promise: { ...msg.promise, action: { ...msg.promise.action, gas } } };
    };
    const [, , [transferName, transferOp], [withdrawName, withdrawOp]] = cases;
    for (const gas of ['30000000000001', '300000000000000', '1']) {
      expect(messageIsFor(withGas(transferName, gas), transferOp, ACCOUNT, 'mainnet', NOW_MS)).toBe(
        false,
      );
    }
    expect(
      messageIsFor(withGas(withdrawName, '30000000000000'), withdrawOp, ACCOUNT, 'mainnet', NOW_MS),
    ).toBe(false);
    const swap: Operation = {
      kind: 'swap',
      token_in: 'nep141:wrap.near',
      amount_in: '5000',
      token_out: 'nep141:usdc.near',
      min_out: '1',
    };
    expect(
      messageIsFor(withGas(transferName, '80000000000000'), swap, ACCOUNT, 'mainnet', NOW_MS),
    ).toBe(false);
  });

  it('holds a swap to its token and amount, with the deposit address as given', () => {
    const toDeposit = message('a transfer inside NEAR Intents');
    const swap: Operation = {
      kind: 'swap',
      token_in: 'nep141:wrap.near',
      amount_in: '5000',
      token_out: 'nep141:usdc.near',
      min_out: '1',
    };
    expect(messageIsFor(toDeposit, swap, ACCOUNT, 'mainnet', NOW_MS)).toBe(true);
    expect(
      messageIsFor(toDeposit, { ...swap, amount_in: '4999' }, ACCOUNT, 'mainnet', NOW_MS),
    ).toBe(false);
    expect(
      messageIsFor(
        toDeposit,
        { ...swap, token_in: 'nep141:usdc.near' },
        ACCOUNT,
        'mainnet',
        NOW_MS,
      ),
    ).toBe(false);
    expect(messageIsFor(message('a transfer of NEAR'), swap, ACCOUNT, 'mainnet', NOW_MS)).toBe(
      false,
    );
  });
});

describe('the client', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
  });
  afterAll(() => {
    vi.useRealTimers();
  });
  const op: Operation = { kind: 'transfer', to: 'bob.near', amount: '1000000000000000000000000' };
  const vector = messages.cases[0];
  const prepared: OperationState = {
    id: 'pay-1',
    status: 'awaiting_signature',
    request_hash: 'h',
    message: vector.message as unknown as RequestMessage,
    tee_half: halves(vector.message as unknown as RequestMessage).tee,
  };

  /** A server that answers `ask` with `state` and records what it is sent. */
  async function stand(state: OperationState) {
    const sent: { method: string; path: string; headers: Record<string, string>; body: string }[] =
      [];
    const fetch = (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      sent.push({
        method: init.method as string,
        path,
        headers: init.headers as Record<string, string>,
        body: (init.body as string) ?? '',
      });
      const answer = path.endsWith('/relay')
        ? { ...state, status: 'success', message: undefined }
        : init.method === 'GET' && path === OPERATION_PATH
          ? { operations: [state] }
          : state;
      return new Response(JSON.stringify(answer), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const client = new WalletContract({
      account: ACCOUNT,
      key: agent(),
      teeKeyHash,
      fetch,
      baseUrl: 'https://api.test/',
    });
    return { client, sent };
  }

  it("asks the network's API, and the one it is given before that", async () => {
    const asked = async (options: { network?: 'mainnet' | 'testnet'; baseUrl?: string }) => {
      const urls: string[] = [];
      const fetch = (async (url: string) => {
        urls.push(url);
        return new Response(JSON.stringify({ operations: [] }));
      }) as unknown as typeof globalThis.fetch;
      const client = new WalletContract({
        account: ACCOUNT,
        key: agent(),
        teeKeyHash,
        fetch,
        ...options,
      });
      await client.list();
      return urls;
    };
    expect(await asked({})).toEqual([`https://api.outlayer.ai${OPERATION_PATH}`]);
    expect(await asked({ network: 'mainnet' })).toEqual([
      `https://api.outlayer.ai${OPERATION_PATH}`,
    ]);
    expect(await asked({ network: 'testnet' })).toEqual([
      `https://testnet-api.outlayer.ai${OPERATION_PATH}`,
    ]);
    expect(await asked({ network: 'testnet', baseUrl: 'https://api.test/' })).toEqual([
      `https://api.test${OPERATION_PATH}`,
    ]);
  });

  it("is made with the hash of the TEE's key, and with nothing else in its place", () => {
    const made = (teeKeyHash: string) =>
      new WalletContract({ account: ACCOUNT, key: agent(), teeKeyHash });
    expect(() => made(teeKeyHash)).not.toThrow();
    for (const wrong of [teeKeyHash.toUpperCase(), teeKeyHash.slice(2), messages.public_key, '']) {
      expect(() => made(wrong), wrong).toThrow(/`teeKeyHash` is the hash/);
    }
    expect(() => made(undefined as unknown as string)).toThrow(CustodyError);
    // one key in both roles is no pair
    expect(() => made(agent().keyHash)).toThrow(/a wallet contract's pair is two keys/);
  });

  it('signs no path an operation id could bend', async () => {
    const { client, sent } = await stand(prepared);
    for (const id of ['', '../../v1/contract', 'a/b', 'a?b=1', 'a b', 'x'.repeat(65), 'é']) {
      await expect(client.ask(id, op), id).rejects.toThrow(/an operation id is 1 to 64/);
      await expect(client.get(id), id).rejects.toThrow(/an operation id is 1 to 64/);
      await expect(client.relay({ ...prepared, id }, op), id).rejects.toThrow(
        /an operation id is 1 to 64/,
      );
    }
    await expect(
      client.relay({ ...prepared, id: undefined as unknown as string }, op),
    ).rejects.toThrow(/an operation id is 1 to 64/);
    expect(sent).toHaveLength(0);
    await expect(client.get('A-z_0-9')).rejects.toThrow(/not for `A-z_0-9`/);
    expect(sent).toHaveLength(1);
  });

  it('signs nothing for a request of another chain, from the future, or past its time', async () => {
    const msg = prepared.message as RequestMessage;
    const over = (message: RequestMessage): OperationState => ({
      ...prepared,
      message,
      tee_half: halves(message).tee,
    });
    const { client, sent } = await stand(prepared);
    for (const message of [
      { ...msg, chain_id: 'testnet' },
      { ...msg, created_at_ns: String(BigInt(NOW_MS + 1) * 1_000_000n) },
      { ...msg, created_at_ns: String(BigInt(NOW_MS - 600_000) * 1_000_000n) },
    ]) {
      await expect(client.relay(over(message), op), message.created_at_ns).rejects.toThrow(
        /made now; it was not signed/,
      );
    }
    expect(sent).toHaveLength(0);
  });

  it('lists what is under way with a request signed for the list', async () => {
    const { client, sent } = await stand(prepared);
    const open = await client.list();
    expect(open.map((o) => [o.id, o.status])).toEqual([[prepared.id, prepared.status]]);
    expect(sent.map((s) => `${s.method} ${s.path} [${s.body}]`)).toEqual([
      `GET ${OPERATION_PATH} []`,
    ]);
    expect(sent[0].headers['x-agent-account']).toBe(ACCOUNT);
  });

  it('asks, signs its half last, and relays', async () => {
    const { client, sent } = await stand(prepared);
    const done = await client.run('pay-1', op);
    expect(done.status).toBe('success');

    expect(sent.map((s) => `${s.method} ${s.path}`)).toEqual([
      `POST ${OPERATION_PATH}`,
      `POST ${OPERATION_PATH}/pay-1/relay`,
    ]);
    expect(JSON.parse(sent[0].body)).toEqual({ id: 'pay-1', op });
    // the body is the agent's half and nothing else: its key and its signature
    const relayed = JSON.parse(sent[1].body) as { agent_half: Half };
    expect(Object.keys(relayed)).toEqual(['agent_half']);
    expect(Object.keys(relayed.agent_half)).toEqual(['public_key', 'signature']);
    const msg = vector.message as unknown as RequestMessage;
    expect(verifyHalf('agent', requestHash(msg), relayed.agent_half, agent().keyHash)).toBe(true);
    for (const request of sent) {
      expect(request.headers['x-agent-account']).toBe(ACCOUNT);
      expect(request.headers['x-agent-signature']).toMatch(/^[A-Za-z0-9+/]{4412}$/);
    }
    expect(sent[0].headers['x-agent-nonce']).not.toBe(sent[1].headers['x-agent-nonce']);
  });

  it('signs nothing for a request that is not the operation', async () => {
    const { client, sent } = await stand(prepared);
    await expect(client.run('pay-1', { ...op, amount: '1' })).rejects.toThrow(/not the operation/);
    expect(sent).toHaveLength(1);
  });

  it("signs nothing when the TEE's half is not valid", async () => {
    const msg = vector.message as unknown as RequestMessage;
    const stranger = halfOver('tee', '5a'.repeat(32), requestHash(msg));
    // the stranger's half is a half: it verifies under the key it carries
    expect(verifyTeeHalf(msg, stranger, toHex(keyHash(base64(stranger.public_key, 1952))))).toBe(
      true,
    );
    for (const [name, tee_half] of [
      ["the agent's half", halves(msg).agent],
      ['a half that verifies under its own key, which is not the key of the pinned hash', stranger],
      [
        "the TEE's key with a stranger's signature",
        { ...prepared.tee_half, signature: stranger.signature },
      ],
      ["the TEE's half of another request", halves({ ...msg, nonce: 1 }).tee],
      ['a signature in hex', 'ab'.repeat(64)],
    ] as [string, Half][]) {
      const { client, sent } = await stand({ ...prepared, tee_half });
      await expect(client.run('pay-1', op), name).rejects.toThrow(/TEE's half/);
      expect(sent, name).toHaveLength(1);
    }
  });

  it('signs nothing for a request of another wallet contract', async () => {
    const msg = { ...(vector.message as unknown as RequestMessage), signer_id: 'other.alice.near' };
    const { client, sent } = await stand({ ...prepared, message: msg, tee_half: halves(msg).tee });
    await expect(client.run('pay-1', op)).rejects.toThrow(/not the operation/);
    expect(sent).toHaveLength(1);
  });

  it('signs one request under an id, and no second one', async () => {
    // The same operation prepared again, as another request, with a TEE half
    // that is valid for it.
    const again = { ...(vector.message as unknown as RequestMessage), nonce: 1 };
    const teeHalf = halves(again).tee;

    const { client, sent } = await stand(prepared);
    await client.relay(prepared, op);
    await client.relay(prepared, op);
    await expect(
      client.relay({ ...prepared, message: again, tee_half: teeHalf }, op),
    ).rejects.toThrow(/another request was already signed/);
    expect(sent).toHaveLength(2);
  });

  it('signs nothing for an answer under another id than the one asked for', async () => {
    // The request is the operation and the TEE's half is valid: only the id is
    // another one, which would let a second request be signed for `pay-1`.
    const { client, sent } = await stand({ ...prepared, id: 'pay-2' });
    await expect(client.run('pay-1', op)).rejects.toThrow(
      /answered for the operation `pay-2`, not for `pay-1`/,
    );
    await expect(client.ask('pay-1', op)).rejects.toThrow(/not for `pay-1`/);
    await expect(client.get('pay-1')).rejects.toThrow(/not for `pay-1`/);
    expect(sent.map((s) => `${s.method} ${s.path}`)).toEqual([
      `POST ${OPERATION_PATH}`,
      `POST ${OPERATION_PATH}`,
      `GET ${OPERATION_PATH}/pay-1`,
    ]);
    // no id at all is another id
    const none = await stand({ ...prepared, id: undefined as unknown as string });
    await expect(none.client.run('pay-1', op)).rejects.toThrow(/not for `pay-1`/);
    expect(none.sent).toHaveLength(1);
  });

  it('refuses an answer in another shape as its own error, with nothing sent', async () => {
    const { client, sent } = await stand(prepared);
    const broken = [
      { ...prepared, message: {} as unknown as RequestMessage },
      {
        ...prepared,
        message: {
          ...(vector.message as unknown as RequestMessage),
          promise: null,
        } as unknown as RequestMessage,
      },
      { ...prepared, tee_half: 7 as unknown as typeof prepared.tee_half },
    ];
    for (const state of broken) {
      await expect(client.relay(state, op)).rejects.toBeInstanceOf(CustodyError);
    }
    await expect(
      client.relay(prepared, { ...op, amount: '05' } as typeof op),
    ).rejects.toBeInstanceOf(CustodyError);
    expect(sent).toHaveLength(0);
  });

  it('reports a request that got no answer, and an answer that is no object, as its own errors', async () => {
    const key = agent();
    const failing = new WalletContract({
      account: (vector.message as unknown as RequestMessage).signer_id,
      key,
      teeKeyHash: 'ab'.repeat(32),
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    await expect(failing.get('pay-1')).rejects.toThrow(
      /got no answer \(fetch failed\): it may or may not/,
    );
    await expect(failing.get('pay-1')).rejects.toBeInstanceOf(CustodyError);
    const nulls = new WalletContract({
      account: (vector.message as unknown as RequestMessage).signer_id,
      key,
      teeKeyHash: 'ab'.repeat(32),
      fetch: (async () => new Response('null', { status: 200 })) as unknown as typeof fetch,
    });
    await expect(nulls.get('pay-1')).rejects.toBeInstanceOf(CustodyError);
    await expect(nulls.ask('pay-1', { ...op, amount: 5 as unknown as string })).rejects.toThrow(
      /decimal number in a string/,
    );
  });

  it('takes no outcome of a relay under another id', async () => {
    // The API answers every request with `pay-1`: relayed as `pay-9`, its
    // outcome is another operation's and is not returned as this one's.
    const { client, sent } = await stand(prepared);
    await expect(client.relay({ ...prepared, id: 'pay-9' }, op)).rejects.toThrow(
      /answered the relay of `pay-9` for the operation `pay-1`; the half was sent/,
    );
    expect(sent.map((s) => `${s.method} ${s.path}`)).toEqual([
      `POST ${OPERATION_PATH}/pay-9/relay`,
    ]);
  });

  it('sends no operation whose number is in another spelling', async () => {
    const { client, sent } = await stand(prepared);
    for (const amount of ['05', '+5', '5.0', '', ' 5']) {
      await expect(client.ask('pay-1', { ...op, amount })).rejects.toThrow(/decimal number/);
    }
    expect(sent).toHaveLength(0);
  });

  it('returns an operation that waits for approvers as it stands', async () => {
    const { client, sent } = await stand({
      id: 'pay-1',
      status: 'pending_approval',
      request_hash: 'h',
      approval_id: 'a',
    });
    expect((await client.run('pay-1', op)).status).toBe('pending_approval');
    expect(sent).toHaveLength(1);
  });

  it('reports a refusal with its code', async () => {
    const fetch = (async () =>
      new Response(JSON.stringify({ error: 'policy_denied', message: 'over the daily limit' }), {
        status: 403,
      })) as unknown as typeof globalThis.fetch;
    const client = new WalletContract({
      account: ACCOUNT,
      key: agent(),
      teeKeyHash,
      fetch,
    });
    await expect(client.ask('pay-1', op)).rejects.toMatchObject({
      code: 'policy_denied',
      status: 403,
    });
  });

  it('names the operation that is prepared and waits, apart from the other conflicts', async () => {
    const key = agent();
    const refusing = (body: Record<string, unknown>) =>
      new WalletContract({
        account: ACCOUNT,
        key,
        teeKeyHash,
        fetch: (async () =>
          new Response(JSON.stringify(body), {
            status: 409,
          })) as unknown as typeof globalThis.fetch,
      });
    const waiting = await refusing({
      error: 'operation_waiting',
      message: 'the operation `pay-1` of this wallet is prepared and not over',
      waiting_operation_id: 'pay-1',
    })
      .ask('pay-2', op)
      .catch((e: unknown) => e);
    expect(waiting).toBeInstanceOf(CustodyError);
    expect(waiting).toMatchObject({
      code: 'operation_waiting',
      status: 409,
      waitingOperationId: 'pay-1',
      message: 'the operation `pay-1` of this wallet is prepared and not over',
    });

    const conflict = await refusing({
      error: 'conflict',
      message: 'the request nonce was already taken',
      waiting_operation_id: 'pay-1',
    })
      .ask('pay-2', op)
      .catch((e: unknown) => e);
    expect(conflict).toMatchObject({ code: 'conflict', status: 409 });
    expect((conflict as CustodyError).waitingOperationId).toBeUndefined();
  });
});

describe('NEP-413', () => {
  // The vector is node:crypto's, and the coordinator's `verify_nep413_signature`
  // accepts it (`test_nep413_agent_key_vector`).
  const request = {
    message: NEP413.message,
    recipient: NEP413.recipient,
    nonce: fromHex(NEP413.nonce_hex, 32),
  };
  const ownerKey = fromHex(NEP413.owner_public_key_hex, 32);
  const signature = fromHex(NEP413.signature_hex, 64);

  it('hashes and verifies as the coordinator does', async () => {
    expect(NEP413_TAG).toBe(2147484061);
    expect(toHex(nep413Hash(request))).toBe(NEP413.signed_hash_hex);
    expect(await verifyNep413(ownerKey, signature, request)).toBe(true);
    const asked = agentKeyRequest(NEP413.owner, NEP413.wallet_id);
    expect(asked.message).toBe(NEP413.message);
    expect(asked.recipient).toBe(NEP413.recipient);
    expect(toHex(asked.nonce)).toBe(NEP413.nonce_hex);
  });

  it('verifies nothing else', async () => {
    const other = agentKeyRequest('bob.near', NEP413.wallet_id);
    expect(await verifyNep413(ownerKey, signature, other)).toBe(false);
    expect(
      await verifyNep413(ownerKey, signature, { ...request, recipient: 'outlayer.near' }),
    ).toBe(false);
    const another = fromHex(STATEMENT.keystore_public_key, 32);
    expect(await verifyNep413(another, signature, request)).toBe(false);
    const flipped = signature.slice();
    flipped[0] ^= 1;
    expect(await verifyNep413(ownerKey, flipped, request)).toBe(false);
    expect(await verifyNep413(ownerKey, signature.slice(0, 63), request)).toBe(false);
  });

  it('is strict: no key of small order, no signature in another encoding', async () => {
    // the identity as the key and as `R`, with `s` = 0: the verification
    // equation holds for every message
    const identity = Uint8Array.of(1, ...new Uint8Array(31));
    const forged = concat(identity, new Uint8Array(32));
    expect(await verifyNep413(identity, forged, request)).toBe(false);
    expect(await verifyNep413(identity, forged, { ...request, message: 'anything at all' })).toBe(
      false,
    );
    // the owner's real key under an `R` of small order
    expect(await verifyNep413(ownerKey, forged, request)).toBe(false);
    // the owner's signature with the group order added to `s`: the same
    // point, another encoding
    const order = 2n ** 252n + 27742317777372353535851937790883648493n;
    let sPlusOrder =
      signature.slice(32).reduceRight((n, byte) => (n << 8n) | BigInt(byte), 0n) + order;
    const malleated = signature.slice();
    for (let i = 32; i < 64; i++) {
      malleated[i] = Number(sPlusOrder & 0xffn);
      sPlusOrder >>= 8n;
    }
    expect(sPlusOrder).toBe(0n);
    expect(toHex(malleated)).not.toBe(toHex(signature));
    expect(await verifyNep413(ownerKey, malleated, request)).toBe(false);
    expect(await verifyNep413(ownerKey, signature, request)).toBe(true);
  });

  it("derives the agent's key the vector names", async () => {
    const seed = agentKeySeed(signature, NEP413.owner, NEP413.wallet_id);
    expect(toHex(seed)).toBe(NEP413.agent_seed);
    const key = AgentKey.fromSeed(seed);
    expect(key.keyHash).toBe(NEP413.agent_key_hash);
    expect(sha256Hex(base64(key.publicKey, 1952))).toBe(NEP413.agent_public_key_sha256);
  });
});

describe("the seal of an agent's key", () => {
  const secret = fromHex(SEAL.recipient_secret, 32);
  const recipient = base64(SEAL.recipient_public_key, 1216);
  const opened = {
    signature: fromHex(SEAL.owner_signature, 64),
    publicKey: fromHex(SEAL.owner_public_key, 32),
  };
  const sealed = base64(SEAL.sealed, AGENT_KEY_SEALED_LEN);

  it("is custody-core's: the one-time key, its hash, the sealed bytes and what they open to", async () => {
    expect(AGENT_KEY_SEALED_FORMAT).toBe(0x04);
    expect(AGENT_KEY_SEALED_LEN).toBe(1233);
    expect(base64Encode(recipientKeyPair(secret).publicKey)).toBe(SEAL.recipient_public_key);
    expect(toHex(recipientKeyHash(recipient))).toBe(SEAL.recipient_key_hash);
    const made = await sealAgentKeyWith(
      recipient,
      SEAL.wallet_id,
      opened,
      fromHex(SEAL.encapsulation_randomness, 64),
    );
    expect(base64Encode(made)).toBe(SEAL.sealed);
    const back = await openAgentKey(secret, SEAL.wallet_id, sealed);
    expect(toHex(back?.signature ?? new Uint8Array())).toBe(SEAL.owner_signature);
    expect(toHex(back?.publicKey ?? new Uint8Array())).toBe(SEAL.owner_public_key);
    // what is sealed is the owner's signature the vector's agent key comes from
    expect(toHex(agentKeySeed(opened.signature, SEAL.owner, SEAL.wallet_id))).toBe(SEAL.agent_seed);
    expect(toHex(nep413Hash({ ...SEAL.nep413, nonce: fromHex(SEAL.nep413.nonce, 32) }))).toBe(
      SEAL.nep413_hash,
    );
  });

  it('is fresh every time and opens the same', async () => {
    const [one, two] = [
      await sealAgentKey(recipient, SEAL.wallet_id, opened),
      await sealAgentKey(recipient, SEAL.wallet_id, opened),
    ];
    expect(one).toHaveLength(AGENT_KEY_SEALED_LEN);
    expect(toHex(one)).not.toBe(toHex(two));
    expect(toHex((await openAgentKey(secret, SEAL.wallet_id, one))?.signature ?? one)).toBe(
      SEAL.owner_signature,
    );
  });

  it('opens for its wallet and its key, whole, and as nothing else', async () => {
    const changed = (at: number, to?: number) => {
      const copy = sealed.slice();
      copy[at] = to ?? copy[at] ^ 1;
      return copy;
    };
    for (const [name, secretKey, walletId, bytes] of [
      ['another wallet', secret, 'another-wallet', sealed],
      ['another key', fromHex('5f'.repeat(32), 32), SEAL.wallet_id, sealed],
      ['the format byte 0x03', secret, SEAL.wallet_id, changed(0, 0x03)],
      ['the format byte 0x02', secret, SEAL.wallet_id, changed(0, 0x02)],
      ['a changed X-Wing ciphertext', secret, SEAL.wallet_id, changed(100)],
      ['a changed X25519 share', secret, SEAL.wallet_id, changed(1100)],
      ['a changed body', secret, SEAL.wallet_id, changed(1130)],
      ['a changed tag', secret, SEAL.wallet_id, changed(1232)],
      ['a truncated seal', secret, SEAL.wallet_id, sealed.slice(0, 1232)],
      ['a longer seal', secret, SEAL.wallet_id, concat(sealed, Uint8Array.of(0))],
      [
        'a zero X25519 share',
        secret,
        SEAL.wallet_id,
        concat(sealed.slice(0, 1089), new Uint8Array(32), sealed.slice(1121)),
      ],
      ['nothing', secret, SEAL.wallet_id, new Uint8Array()],
    ] as [string, Uint8Array, string, Uint8Array][]) {
      expect(await openAgentKey(secretKey, walletId, bytes), name).toBeNull();
    }
  });

  it('reports a runtime that cannot decrypt as that, not as a seal to another key', async () => {
    const decrypt = vi
      .spyOn(globalThis.crypto.subtle, 'decrypt')
      .mockRejectedValue(new DOMException('AES-GCM is not supported', 'NotSupportedError'));
    try {
      await expect(openAgentKey(secret, SEAL.wallet_id, sealed)).rejects.toThrow(/not supported/);
    } finally {
      decrypt.mockRestore();
    }
    expect(await openAgentKey(secret, SEAL.wallet_id, sealed)).not.toBeNull();
  });

  it('seals a signature and its key to a key of the right length, and nothing else', async () => {
    await expect(sealAgentKey(recipient.slice(1), SEAL.wallet_id, opened)).rejects.toThrow(/1216/);
    await expect(
      sealAgentKey(recipient, SEAL.wallet_id, { ...opened, signature: new Uint8Array(32) }),
    ).rejects.toThrow(/64-byte signature/);
  });
});

describe('a setup', () => {
  const walletId = NEP413.wallet_id;
  const owner = NEP413.owner;
  const signedByOwner = new Uint8Array([
    ...fromHex(NEP413.signature_hex, 64),
    ...fromHex(NEP413.owner_public_key_hex, 32),
  ]);
  const AGENT_KEY = AgentKey.fromSeed(fromHex(NEP413.agent_seed, 32));
  /** The agent's public key as the API carries it, and its hash as the chain holds it. */
  const AGENT = AGENT_KEY.publicKey;
  const AGENT_HASH = AGENT_KEY.keyHash;
  /** The hash of the TEE's key. */
  const TEE = keys.tee.key_hash;
  const PAIR = AGENT_HASH + TEE;

  /** What the owner's page does: seal the owner's signature and its key to the setup's key. */
  async function sealedFor(
    recipient: string,
    plaintext = signedByOwner,
    wallet = walletId,
  ): Promise<string> {
    return base64Encode(
      await sealAgentKey(base64(recipient, 1216), wallet, {
        signature: plaintext.slice(0, 64),
        publicKey: plaintext.slice(64),
      }),
    );
  }

  /** A signature of the agent key's message by another key, followed by that key. */
  async function signedBy(seedHex: string, message: string): Promise<Uint8Array> {
    const pkcs8 = fromHex(`302e020100300506032b657004220420${seedHex}`, 48);
    const key = await crypto.subtle.importKey('pkcs8', pkcs8 as BufferSource, 'Ed25519', true, [
      'sign',
    ]);
    const hash = nep413Hash({
      message,
      recipient: NEP413.recipient,
      nonce: fromHex(NEP413.nonce_hex, 32),
    });
    const signature = new Uint8Array(
      await crypto.subtle.sign('Ed25519', key, hash as BufferSource),
    );
    const jwk = await crypto.subtle.exportKey('jwk', key);
    const pub = Uint8Array.from(
      atob(`${(jwk.x as string).replace(/-/g, '+').replace(/_/g, '/')}=`),
      (c) => c.charCodeAt(0),
    );
    return new Uint8Array([...signature, ...pub]);
  }

  it("opens the owner's signature the page sealed, for this wallet and this key alone", async () => {
    const setup = SetupKey.generate();
    expect(base64(setup.publicKey, 1216)).toHaveLength(1216);
    expect(setup.hash).toBe(toHex(recipientKeyHash(base64(setup.publicKey, 1216))));
    expect(SetupKey.generate().publicKey).not.toBe(setup.publicKey);
    const sealed = await sealedFor(setup.publicKey);
    const opened = await setup.open(sealed, walletId);
    expect(toHex(opened.signature)).toBe(NEP413.signature_hex);
    expect(opened.publicKey).toBe(NEP413.owner_public_key);

    await expect(setup.open(sealed, 'another-wallet')).rejects.toThrow(/does not open/);
    await expect(SetupKey.generate().open(sealed, walletId)).rejects.toThrow(/does not open/);
    await expect(
      setup.open(await sealedFor(setup.publicKey, signedByOwner, 'another-wallet'), walletId),
    ).rejects.toThrow(/does not open/);
    await expect(setup.open('AAAA', walletId)).rejects.toThrow(/not a sealed owner's signature/);
    // 145 bytes under the format byte 0x03: not a seal of this format or length
    const shortSeal = base64Encode(concat(Uint8Array.of(0x03), new Uint8Array(32 + 96 + 16)));
    await expect(setup.open(shortSeal, walletId)).rejects.toThrow(/not a sealed owner's signature/);
    // the right length under that byte
    const bytes = base64(sealed, AGENT_KEY_SEALED_LEN);
    bytes[0] = 0x03;
    await expect(setup.open(base64Encode(bytes), walletId)).rejects.toThrow(/does not open/);
    // the seal in another spelling of base64
    await expect(setup.open(`${sealed}\n`, walletId)).rejects.toThrow(
      /not a sealed owner's signature/,
    );
  });

  /** The chain as the RPC answers it: the owner's keys, the DAO, and each account's pair. */
  interface Chain {
    fullAccess: Record<string, string>; // key → its permission, for `owner`
    approved: boolean;
    pairs: Record<string, string>;
    /** The build of an account that has a pair, when it is not the published one. */
    builds?: Record<string, string>;
  }
  const rpcAnswer = (chain: Chain, init: RequestInit): Response => {
    const params = JSON.parse(init.body as string).params;
    if (params.request_type === 'view_access_key') {
      const permission =
        params.account_id === owner ? chain.fullAccess[params.public_key] : undefined;
      return new Response(
        JSON.stringify(
          permission === undefined
            ? { jsonrpc: '2.0', id: 'x', error: { cause: { name: 'UNKNOWN_ACCESS_KEY' } } }
            : { jsonrpc: '2.0', id: 'x', result: { nonce: 1, permission } },
        ),
      );
    }
    if (params.request_type === 'view_account') {
      const build = chain.builds?.[params.account_id] ?? WALLET_CONTRACT_CODE_HASH_HEX;
      return new Response(
        JSON.stringify(
          chain.pairs[params.account_id] === undefined
            ? { jsonrpc: '2.0', id: 'x', error: { cause: { name: 'UNKNOWN_ACCOUNT' } } }
            : {
                jsonrpc: '2.0',
                id: 'x',
                result: {
                  code_hash: '11111111111111111111111111111111',
                  global_contract_hash: base58Encode(fromHex(build, 32)),
                },
              },
        ),
      );
    }
    if (params.method_name === 'is_keystore_approved') return daoAnswers(chain.approved);
    if (params.method_name === 'w_public_key') {
      const pair = chain.pairs[params.account_id];
      return pair === undefined
        ? new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 'x',
              error: { cause: { name: 'NO_CONTRACT_CODE' } },
            }),
          )
        : daoAnswers(pair);
    }
    throw new Error(`unexpected RPC query ${JSON.stringify(params)}`);
  };

  it('is opened with a one-time key and collected when the owner has finished', async () => {
    let stored: { recipient?: string } = {};
    let answer: Record<string, unknown> = { wallet_id: walletId, done: false, collected: false };
    /** Each time the agent told the API it stored its key. */
    let collectedCalls = 0;
    const own0s = deterministicAccount(AGENT_HASH, TEE);
    const otherBuild = 'ab'.repeat(32);
    const onOther = deterministicAccount(AGENT_HASH, TEE, otherBuild);
    const chain: Chain = {
      fullAccess: { [NEP413.owner_public_key]: 'FullAccess' },
      approved: true,
      pairs: {
        'trader.alice.near': PAIR,
        [own0s]: PAIR,
        '0sam.near': PAIR,
        'alice.near': PAIR,
        'a.trader.alice.near': PAIR,
        'mallory.near': PAIR,
        'xalice.near': PAIR,
        'alice.near.mallory.near': PAIR,
        near: PAIR,
        [onOther]: PAIR,
      },
      builds: { [onOther]: otherBuild },
    };
    const teeKey = await statedTeeKey(TEE, owner, walletId);
    const fetch = (async (url: string, init: RequestInit) => {
      if (url === 'https://rpc.test') return rpcAnswer(chain, init);
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer wk_test');
      if (new URL(url).pathname === '/wallet/v1/contract/key') {
        return new Response(JSON.stringify(teeKey));
      }
      if (new URL(url).pathname === '/wallet/v1/contract/setup/collected') {
        expect(init.method).toBe('POST');
        expect(init.body).toBeUndefined();
        collectedCalls += 1;
        return new Response(
          JSON.stringify({ ...answer, sealed_agent_key: undefined, collected: true }),
        );
      }
      expect(new URL(url).pathname).toBe('/wallet/v1/contract/setup');
      if (init.method === 'POST') {
        stored = { recipient: JSON.parse(init.body as string).recipient_public_key };
        return new Response(
          JSON.stringify({ token: 'ab'.repeat(32), expires_at: '2027-01-01T00:00:00Z' }),
        );
      }
      return new Response(JSON.stringify(answer));
    }) as unknown as typeof globalThis.fetch;
    const options = {
      apiKey: 'wk_test',
      baseUrl: 'https://api.test',
      appUrl: 'https://app.test/',
      owner,
      walletId,
      keystoreDaoId: STATEMENT.dao,
      rpcUrl: 'https://rpc.test',
      fetch,
    };

    const opened = await openSetup(options);
    expect(opened.key.publicKey).toMatch(/^[A-Za-z0-9+/]{1622}==$/);
    expect(opened.key.hash).toMatch(/^[0-9a-f]{64}$/);
    // the link carries the hash of the one-time key, the API the key itself
    expect(opened.url).toBe(
      `https://app.test/wallet/custody#to=${opened.key.hash}&setup=${'ab'.repeat(32)}`,
    );
    expect(stored.recipient).toBe(opened.key.publicKey);
    expect(await collectSetup(options, opened.key)).toBeNull();
    expect(collectedCalls).toBe(0);

    const done = {
      wallet_id: walletId,
      done: true,
      account_id: 'trader.alice.near',
      agent_public_key: AGENT,
      sealed_agent_key: await sealedFor(opened.key.publicKey),
      collected: false,
    };
    answer = done;
    // collecting drops nothing: the sealed key stays until the agent says it has the seed
    const collected = await collectSetup(options, opened.key);
    expect(collectedCalls).toBe(0);
    expect(collected?.sealedKeyDropped).toBe(false);
    expect(collected?.dropError).toBeUndefined();
    expect(collected?.account).toBe('trader.alice.near');
    expect(collected?.key.publicKey).toBe(AGENT);
    expect(collected?.key.keyHash).toBe(NEP413.agent_key_hash);
    expect(toHex(collected?.seed ?? new Uint8Array())).toBe(NEP413.agent_seed);
    expect(collected?.teeKeyHash).toBe(TEE);
    // a setup whose sealed key was dropped carries none
    answer = { ...done, sealed_agent_key: undefined, collected: true };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(/its sealed key is gone/);
    answer = done;
    // the setup is held to the agent's own record of its wallet id
    await expect(
      collectSetup({ ...options, walletId: 'another-wallet' }, opened.key),
    ).rejects.toThrow(/not of this agent's wallet another-wallet/);
    await expect(
      collectSetup({ ...options, walletId: undefined as unknown as string }, opened.key),
    ).rejects.toThrow(/`walletId` is the agent's OutLayer wallet id/);
    // an API that names another wallet for the setup, with the agent's record in place
    answer = { ...done, wallet_id: 'another-wallet' };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /the setup is of the wallet "another-wallet", not of this agent's wallet/,
    );
    answer = { ...done, wallet_id: undefined };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(/not of this agent's wallet/);
    answer = done;

    // a key the API recorded that the signature does not make is not taken
    collectedCalls = 0;
    answer = { ...done, agent_public_key: agent().publicKey };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /not the agent's key the API recorded/,
    );

    // the account holds the pair on chain, whatever the API says of it
    answer = { ...done, account_id: 'other.alice.near' };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /runs no wallet contract on chain/,
    );
    chain.pairs['other.alice.near'] = TEE + AGENT_HASH;
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /holds another pair of key hashes on chain/,
    );
    chain.pairs['other.alice.near'] = AGENT_HASH + 'cd'.repeat(32);
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /holds another pair of key hashes on chain/,
    );
    // nothing that was refused told the API the key was stored
    expect(collectedCalls).toBe(0);

    // a 0s account: taken when it is the wallet contract of this agent key and TEE key
    answer = { ...done, account_id: own0s };
    expect((await collectSetup(options, opened.key))?.account).toBe(own0s);
    // the owner's own account, and an account under it at any depth
    for (const account of ['alice.near', 'a.trader.alice.near']) {
      answer = { ...done, account_id: account };
      expect((await collectSetup(options, opened.key))?.account).toBe(account);
    }
    // any other account is refused, though it answers with the pair on chain:
    // anyone can deploy a contract that does. A named account that starts
    // with 0s is a named account.
    for (const account of [
      '0sam.near',
      'mallory.near',
      'xalice.near',
      'alice.near.mallory.near',
      'near',
      own0s.toUpperCase(),
    ]) {
      chain.pairs[account] = PAIR;
      answer = { ...done, account_id: account };
      await expect(collectSetup(options, opened.key), account).rejects.toThrow(
        /or an account under alice.near; it was not taken/,
      );
    }
    const other0s = deterministicAccount(TEE, AGENT_HASH);
    chain.pairs[other0s] = PAIR;
    answer = { ...done, account_id: other0s };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /is not the wallet contract of the agent's key/,
    );

    // the owner's account answering with the pair from another contract than a wallet contract
    chain.builds!['alice.near'] = 'cd'.repeat(32);
    answer = { ...done, account_id: 'alice.near' };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(/runs the build cdcd/);
    chain.builds = { [onOther]: otherBuild };

    // a 0s account on another build: refused by default, taken when that build is accepted
    answer = { ...done, account_id: onOther };
    await expect(collectSetup(options, opened.key)).rejects.toThrow(/on the builds/);
    const accepting = { ...options, walletContractBuilds: [otherBuild] };
    expect((await collectSetup(accepting, opened.key))?.account).toBe(onOther);

    // another owner: the signature is not of that owner's message
    answer = done;
    await expect(collectSetup({ ...options, owner: 'mallory.near' }, opened.key)).rejects.toThrow(
      /not a signature of the agent key's message for mallory.near's wallet/,
    );

    // the signing key is no full-access key of the owner: removed, or a function-call key
    chain.fullAccess[NEP413.owner_public_key] = undefined as unknown as string;
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /not a full-access key of alice.near/,
    );
    chain.fullAccess[NEP413.owner_public_key] = { FunctionCall: {} } as unknown as string;
    await expect(collectSetup(options, opened.key)).rejects.toThrow(
      /not a full-access key of alice.near/,
    );
  });

  it('makes no link from a token that is not 32 bytes of hex', async () => {
    const opening = (answer: unknown) =>
      openSetup({
        apiKey: 'wk_test',
        baseUrl: 'https://api.test',
        fetch: (async () => new Response(JSON.stringify(answer))) as unknown as typeof fetch,
      });
    const expires_at = '2027-01-01T00:00:00Z';
    const token = 'ab'.repeat(32);
    // a token that carries a second `to`: the hash of a key of the API's own
    for (const bad of [
      `${token}&to=${'cd'.repeat(32)}`,
      `${token}#`,
      token.toUpperCase(),
      token.slice(2),
      '',
      undefined,
      null,
      7,
      { toString: () => token },
    ]) {
      await expect(opening({ token: bad, expires_at }), String(bad)).rejects.toThrow(
        /no setup token/,
      );
    }
    await expect(opening({ expires_at })).rejects.toThrow(/no setup token/);
    await expect(opening({ token })).rejects.toThrow(/when the setup expires/);
    await expect(opening({ token, expires_at: 1798761600 })).rejects.toThrow(
      /when the setup expires/,
    );
    const opened = await opening({ token, expires_at });
    // `to` is the agent's and stands first: the page reads the first of a name
    expect(opened.url).toBe(
      `https://app.outlayer.ai/wallet/custody#to=${opened.key.hash}&setup=${token}`,
    );
    expect(new URLSearchParams(opened.url.split('#')[1]).getAll('to')).toEqual([opened.key.hash]);
    expect(opened.expiresAt).toBe(expires_at);
  });

  it('keeps its secrets out of every listing of its keys', async () => {
    const seedHex = NEP413.agent_seed;
    const key = AgentKey.fromSeed(fromHex(seedHex, 32));
    const secretKey = keyPair(fromHex(seedHex, 32)).secretKey;
    const setup = SetupKey.generate();
    for (const [name, object, publicParts] of [
      ['AgentKey', key, ['publicKey', 'keyHash']],
      ['SetupKey', setup, ['publicKey', 'hash']],
    ] as const) {
      expect(Object.keys(object), name).toEqual(publicParts);
      expect(Object.getOwnPropertyNames(object), name).toEqual(publicParts);
      expect(Object.getOwnPropertySymbols(object), name).toEqual([]);
      expect(Object.keys(JSON.parse(JSON.stringify(object))), name).toEqual(publicParts);
      expect(Object.keys(JSON.parse(JSON.stringify({ nested: [object] })).nested[0])).toEqual(
        publicParts,
      );
      for (const shown of [
        inspect(object),
        inspect({ nested: object }, { depth: 9 }),
        `${inspect(object, { showHidden: true })}`,
      ]) {
        expect(shown, name).not.toMatch(/Uint8Array|secret/i);
      }
      expect(structuredClone({ ...object }), name).toEqual(
        Object.fromEntries(publicParts.map((part) => [part, (object as never)[part]])),
      );
    }
    // no text form of the agent's key carries a run of its secret key
    const texts = [JSON.stringify(key), inspect(key, { showHidden: true, depth: 9 })];
    // past the first 32 bytes, which a secret key shares with its public key
    for (const run of [
      toHex(secretKey.slice(32, 48)),
      base64Encode(secretKey).slice(44, 68),
      seedHex,
    ]) {
      for (const text of texts) expect(text).not.toContain(run);
    }
    expect(JSON.stringify(key).length).toBeLessThan(2800);
    // and it still signs
    const msg = messages.cases[0].message as unknown as RequestMessage;
    expect(verifyHalf('agent', requestHash(msg), key.signHalf(msg), key.keyHash)).toBe(true);
  });

  it('is destroyed with its secret, and opens nothing after', async () => {
    const setup = SetupKey.generate();
    const sealed = await sealedFor(setup.publicKey);
    expect(toHex((await setup.open(sealed, walletId)).signature)).toBe(NEP413.signature_hex);
    setup.destroy();
    await expect(setup.open(sealed, walletId)).rejects.toThrow(/was destroyed/);
    setup.destroy();
    expect(setup.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('drops the sealed key only once the agent has stored its seed', async () => {
    const teeKey = await statedTeeKey(TEE, owner, walletId);
    const chain: Chain = {
      fullAccess: { [NEP413.owner_public_key]: 'FullAccess' },
      approved: true,
      pairs: { 'trader.alice.near': PAIR },
    };
    /** A setup the owner finished, whose `collected` route answers with `drop()`. */
    const stand = async (drop: () => Response | Promise<Response>) => {
      const setup = SetupKey.generate();
      const sealed_agent_key = await sealedFor(setup.publicKey);
      const calls: string[] = [];
      const fetch = (async (url: string, init: RequestInit) => {
        if (url === 'https://rpc.test') return rpcAnswer(chain, init);
        const path = new URL(url).pathname;
        if (path === '/wallet/v1/contract/key') return new Response(JSON.stringify(teeKey));
        if (path === '/wallet/v1/contract/setup/collected') {
          expect(init.method).toBe('POST');
          expect(init.body).toBeUndefined();
          calls.push('collected');
          return drop();
        }
        return new Response(
          JSON.stringify({
            wallet_id: walletId,
            done: true,
            account_id: 'trader.alice.near',
            agent_public_key: AGENT,
            sealed_agent_key,
            collected: false,
          }),
        );
      }) as unknown as typeof globalThis.fetch;
      const options = {
        apiKey: 'wk_test',
        baseUrl: 'https://api.test',
        owner,
        walletId,
        keystoreDaoId: STATEMENT.dao,
        rpcUrl: 'https://rpc.test',
        fetch,
      };
      return { setup, sealed_agent_key, calls, options };
    };
    const dropped = () => new Response(JSON.stringify({ done: true, collected: true }));

    // with `store`: stored first, dropped after, and the one-time key destroyed
    const one = await stand(dropped);
    const kept: string[] = [];
    const collected = await collectSetup(
      {
        ...one.options,
        store: (stored) => {
          expect(one.calls).toEqual([]);
          expect(Object.keys(stored)).toEqual(['account', 'key', 'seed', 'teeKeyHash']);
          kept.push(toHex(stored.seed));
        },
      },
      one.setup,
    );
    expect(kept).toEqual([NEP413.agent_seed]);
    expect(one.calls).toEqual(['collected']);
    expect(collected?.sealedKeyDropped).toBe(true);
    expect(collected?.dropError).toBeUndefined();
    expect(toHex(collected?.seed ?? new Uint8Array())).toBe(NEP413.agent_seed);
    await expect(one.setup.open(one.sealed_agent_key, walletId)).rejects.toThrow(/was destroyed/);

    // a store that fails: nothing is dropped, and the setup is collected again
    const two = await stand(dropped);
    await expect(
      collectSetup(
        {
          ...two.options,
          store: () => {
            throw new Error('the disk is full');
          },
        },
        two.setup,
      ),
    ).rejects.toThrow(/the disk is full/);
    expect(two.calls).toEqual([]);
    expect((await collectSetup(two.options, two.setup))?.key.publicKey).toBe(AGENT);

    // stored, and then the drop fails: the key is returned, with what happened
    for (const failing of [
      () =>
        new Response(JSON.stringify({ error: 'internal_error', message: 'try again' }), {
          status: 500,
        }),
      () => Promise.reject(new TypeError('fetch failed')),
    ]) {
      const three = await stand(failing);
      const storedSeeds: string[] = [];
      const kept3 = await collectSetup(
        { ...three.options, store: (stored) => void storedSeeds.push(toHex(stored.seed)) },
        three.setup,
      );
      expect(storedSeeds).toEqual([NEP413.agent_seed]);
      expect(three.calls).toEqual(['collected']);
      expect(kept3?.sealedKeyDropped).toBe(false);
      expect(kept3?.dropError).toBeInstanceOf(Error);
      expect(kept3?.key.publicKey).toBe(AGENT);
      expect(toHex(kept3?.seed ?? new Uint8Array())).toBe(NEP413.agent_seed);
      // the one-time key is kept while the sealed key is: the setup opens again
      expect(toHex((await three.setup.open(three.sealed_agent_key, walletId)).signature)).toBe(
        NEP413.signature_hex,
      );
      // the drop alone is tried again, and fails the same way
      await expect(dropSealedKey(three.options, three.setup)).rejects.toThrow();
      expect(three.calls).toEqual(['collected', 'collected']);
      await expect(three.setup.open(three.sealed_agent_key, walletId)).resolves.toBeDefined();
    }

    // without `store`: nothing is dropped; the agent stores and drops itself
    const four = await stand(dropped);
    const plain = await collectSetup(four.options, four.setup);
    expect(four.calls).toEqual([]);
    expect(plain?.sealedKeyDropped).toBe(false);
    expect((await collectSetup(four.options, four.setup))?.key.publicKey).toBe(AGENT);
    await dropSealedKey(four.options, four.setup);
    expect(four.calls).toEqual(['collected']);
    await expect(four.setup.open(four.sealed_agent_key, walletId)).rejects.toThrow(/was destroyed/);
    // the drop alone, with no key at hand, as an agent that restarted makes it
    await dropSealedKey(four.options);
    expect(four.calls).toEqual(['collected', 'collected']);

    // a one-time key saved as text and made again in a later run collects the same
    const five = await stand(dropped);
    const saved = five.setup.exportSecret();
    expect(saved).toMatch(new RegExp(`^${SETUP_KEY_SECRET_PREFIX}[0-9a-f]{64}$`));
    five.setup.destroy();
    expect(() => five.setup.exportSecret()).toThrow(/was destroyed/);
    const restored = SetupKey.importSecret(saved);
    expect(restored).not.toBe(five.setup);
    expect(restored.publicKey).toBe(five.setup.publicKey);
    expect(restored.hash).toBe(five.setup.hash);
    expect(restored.exportSecret()).toBe(saved);
    const fiveSeeds: string[] = [];
    const kept5 = await collectSetup(
      { ...five.options, store: (stored) => void fiveSeeds.push(toHex(stored.seed)) },
      restored,
    );
    expect(fiveSeeds).toEqual([NEP413.agent_seed]);
    expect(kept5?.key.publicKey).toBe(AGENT);
    expect(kept5?.sealedKeyDropped).toBe(true);
    expect(five.calls).toEqual(['collected']);
    await expect(restored.open(five.sealed_agent_key, walletId)).rejects.toThrow(/was destroyed/);
  });

  it('makes a saved one-time key again only from the text it wrote', async () => {
    const setup = SetupKey.generate();
    const saved = setup.exportSecret();
    const hex = saved.slice(SETUP_KEY_SECRET_PREFIX.length);
    for (const wrong of [
      '',
      hex, // without the prefix
      saved.slice(0, -1), // truncated
      saved.slice(0, -2),
      `${saved}0`,
      `${saved}\n`,
      saved.toUpperCase(),
      SETUP_KEY_SECRET_PREFIX + hex.toUpperCase(),
      `outlayer-setup-key-v2:${hex}`,
      `${SETUP_KEY_SECRET_PREFIX}${'g'.repeat(64)}`,
      undefined as unknown as string,
      setup.publicKey,
    ]) {
      expect(() => SetupKey.importSecret(wrong), JSON.stringify(wrong)).toThrow(CustodyError);
      expect(() => SetupKey.importSecret(wrong)).toThrow(/not a saved one-time key of a setup/);
    }
    // another key's text makes another key, whose seal does not open
    const sealed = await sealedFor(setup.publicKey);
    const other = SetupKey.importSecret(SetupKey.generate().exportSecret());
    expect(other.hash).not.toBe(setup.hash);
    await expect(other.open(sealed, walletId)).rejects.toThrow(/does not open/);
    await expect(SetupKey.importSecret(saved).open(sealed, walletId)).resolves.toBeDefined();
  });

  it("takes no signature that is not the owner's over this wallet's message", async () => {
    const MALLORY_SEED = 'f5e5767cf153319517630f226876b86c8160cc583bc013744c6bf255f5cc0ee5';
    const chain: Chain = {
      fullAccess: { [NEP413.owner_public_key]: 'FullAccess' },
      approved: true,
      pairs: {},
    };
    const teeKey = await statedTeeKey(TEE, owner, walletId);
    let collectedCalls = 0;
    const run = async (plaintext: Uint8Array, sealed?: string) => {
      const setup = SetupKey.generate();
      const sealed_agent_key = sealed ?? (await sealedFor(setup.publicKey, plaintext));
      // whatever key the seal makes, the API records it and the chain answers with it:
      // the API made the account itself
      const made = AgentKey.fromSeed(agentKeySeed(plaintext.slice(0, 64), owner, walletId));
      chain.pairs['trader.alice.near'] = made.keyHash + TEE;
      const fetch = (async (url: string, init: RequestInit) => {
        if (url === 'https://rpc.test') return rpcAnswer(chain, init);
        if (new URL(url).pathname === '/wallet/v1/contract/key') {
          return new Response(JSON.stringify(teeKey));
        }
        if (init.method === 'POST') collectedCalls += 1;
        return new Response(
          JSON.stringify({
            wallet_id: walletId,
            done: true,
            account_id: 'trader.alice.near',
            agent_public_key: made.publicKey,
            sealed_agent_key,
            collected: false,
          }),
        );
      }) as unknown as typeof globalThis.fetch;
      return collectSetup(
        {
          apiKey: 'wk_test',
          baseUrl: 'https://api.test',
          owner,
          walletId,
          keystoreDaoId: STATEMENT.dao,
          rpcUrl: 'https://rpc.test',
          fetch,
        },
        setup,
      );
    };
    expect((await run(signedByOwner))?.key.publicKey).toBe(AGENT);
    expect(collectedCalls).toBe(0);
    // the API's own key, signing the owner's message: verifies, but is no key of the owner
    const mallory = await signedBy(MALLORY_SEED, NEP413.message);
    await expect(run(mallory)).rejects.toThrow(/not a full-access key of alice.near/);
    // the API's own key named as the owner's, beside the owner's real signature
    const swapped = new Uint8Array([...signedByOwner.slice(0, 64), ...mallory.slice(64)]);
    await expect(run(swapped)).rejects.toThrow(/not a signature of the agent key's message/);
    // the owner's own key over another wallet's message
    const otherWallet = NEP413.message.replace(walletId, 'another-wallet');
    const ownerOther = await signedBy(NEP413.owner_secret_seed, otherWallet);
    await expect(run(ownerOther)).rejects.toThrow(/not a signature of the agent key's message/);
    // random bytes in the place of a signature
    const random = crypto.getRandomValues(new Uint8Array(96));
    await expect(run(random)).rejects.toThrow(/not a signature of the agent key's message/);
    // 145 bytes under the format byte 0x03, of the API's making
    const shortSeal = base64Encode(concat(Uint8Array.of(0x03), new Uint8Array(32 + 96 + 16)));
    await expect(run(signedByOwner, shortSeal)).rejects.toThrow(/not a sealed owner's signature/);
    // nothing told the API the key was stored
    expect(collectedCalls).toBe(0);
  });

  it('takes no TEE key the keystore did not state, or a DAO did not approve the keystore of', async () => {
    const done = {
      wallet_id: walletId,
      done: true,
      account_id: 'trader.alice.near',
      agent_public_key: AGENT,
    };
    const run = async (teeKey: unknown, approved: boolean) => {
      const setup = SetupKey.generate();
      const sealed_agent_key = await sealedFor(setup.publicKey);
      const chain: Chain = {
        fullAccess: { [NEP413.owner_public_key]: 'FullAccess' },
        approved,
        pairs: { 'trader.alice.near': PAIR },
      };
      const fetch = (async (url: string, init: RequestInit) => {
        if (url === 'https://rpc.test') return rpcAnswer(chain, init);
        if (new URL(url).pathname === '/wallet/v1/contract/key') {
          return new Response(JSON.stringify(teeKey));
        }
        return new Response(JSON.stringify({ ...done, sealed_agent_key }));
      }) as unknown as typeof globalThis.fetch;
      return collectSetup(
        {
          apiKey: 'wk_test',
          baseUrl: 'https://api.test',
          owner,
          walletId,
          keystoreDaoId: STATEMENT.dao,
          rpcUrl: 'https://rpc.test',
          fetch,
        },
        setup,
      );
    };
    const stated = await statedTeeKey(TEE, owner, walletId);
    expect((await run(stated, true))?.teeKeyHash).toBe(TEE);
    // the API swaps the hash: the statement no longer holds
    await expect(run({ ...stated, tee_key_hash: AGENT_HASH }, true)).rejects.toThrow(
      /does not state this TEE key/,
    );
    // no statement at all
    await expect(run({ tee_key_hash: TEE }, true)).rejects.toThrow(CustodyError);
    // a statement by a keystore the DAO does not approve
    await expect(run(stated, false)).rejects.toThrow(
      /is not a keystore dao.outlayer.near approved/,
    );
    // a statement for another wallet
    await expect(run(await statedTeeKey(TEE, owner, 'another-wallet'), true)).rejects.toThrow(
      /does not state this TEE key/,
    );
    // a statement of this wallet's key under a root the SDK does not accept,
    // signed by the approved keystore: refused as it stands
    await expect(
      run(await statedTeeKey(TEE, owner, walletId, 1, 'ckd-bls12-381:1'), true),
    ).rejects.toThrow(/under the root "ckd-bls12-381:1", which is not one of ckd-bls12-381:0/);
    // and for another standard
    await expect(run({ ...stated, standard: 'wallet-two-key' }, true)).rejects.toThrow(
      /not for wallet-two-key-ml-dsa-65/,
    );
    // a statement for another owner
    await expect(run(await statedTeeKey(TEE, 'mallory.near', walletId), true)).rejects.toThrow(
      /not for an owner scope of alice.near/,
    );
  });
});

describe('a wallet contract at its deterministic address', () => {
  it("is custody-core's state, StateInit and 0s address", () => {
    expect(deterministic.cases).toHaveLength(3);
    for (const c of deterministic.cases) {
      const [agentHash, teeHash] = [c.pair.slice(0, 64), c.pair.slice(64)];
      expect(toHex(stateBytes(agentHash, teeHash))).toBe(c.state);
      expect(toHex(stateInitBytes(agentHash, teeHash, c.code_hash_hex))).toBe(c.state_init);
      expect(deterministicAccount(agentHash, teeHash, c.code_hash_hex)).toBe(c.account_id);
    }
    // the pairs of the other vectors
    expect(deterministic.cases[0].pair).toBe(messages.public_key);
    expect(deterministic.cases[1].pair).toBe(keys.agent.key_hash + keys.tee.key_hash);
  });

  it('has no state and no address for one key in both roles', () => {
    const hash = keys.agent.key_hash;
    expect(() => stateBytes(hash, hash)).toThrow(/are two keys/);
    expect(() => stateInitBytes(hash, hash)).toThrow(/are two keys/);
    expect(() => deterministicAccount(hash, hash)).toThrow(/are two keys/);
  });

  it('defaults to the published build', () => {
    const c = deterministic.cases[0];
    expect(c.code_hash_hex).toBe(WALLET_CONTRACT_CODE_HASH_HEX);
    expect(deterministicAccount(c.pair.slice(0, 64), c.pair.slice(64))).toBe(c.account_id);
  });
});
