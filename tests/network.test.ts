import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentKey,
  NETWORK_BASE_URLS,
  NETWORK_ENV,
  OutlayerClient,
  WalletContract,
  fetchWebhookKeys,
  fromHex,
  openSetup,
  resolveNetwork,
} from '../src/index.js';
import keys from './fixtures/custody/keys.json';
import messages from './fixtures/custody/messages.json';

/** A fetch that records the URL of each request and answers `body`. */
function recording(body: unknown) {
  const urls: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    urls.push(input instanceof Request ? input.url : String(input));
    return new Response(JSON.stringify(body), {
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;
  return { urls, fetch };
}

const MAINNET = NETWORK_BASE_URLS.mainnet;
const TESTNET = NETWORK_BASE_URLS.testnet;

describe('the network of a call', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is the call's own, else OUTLAYER_NETWORK, else mainnet", () => {
    expect(NETWORK_ENV).toBe('OUTLAYER_NETWORK');
    vi.stubEnv(NETWORK_ENV, undefined);
    expect(resolveNetwork()).toBe('mainnet');
    expect(resolveNetwork('testnet')).toBe('testnet');

    vi.stubEnv(NETWORK_ENV, 'testnet');
    expect(resolveNetwork()).toBe('testnet');
    expect(resolveNetwork('mainnet')).toBe('mainnet');

    vi.stubEnv(NETWORK_ENV, 'mainnet');
    expect(resolveNetwork()).toBe('mainnet');
    expect(resolveNetwork('testnet')).toBe('testnet');
  });

  it('refuses any other value of OUTLAYER_NETWORK, and an explicit network never reads it', () => {
    for (const wrong of ['', 'Testnet', 'TESTNET', ' testnet', 'testnet\n', 'devnet', 'main']) {
      vi.stubEnv(NETWORK_ENV, wrong);
      expect(() => resolveNetwork(), JSON.stringify(wrong)).toThrow(
        `OUTLAYER_NETWORK is ${JSON.stringify(wrong)}: it is 'mainnet' or 'testnet', or unset for mainnet`,
      );
      expect(resolveNetwork('testnet')).toBe('testnet');
      expect(resolveNetwork('mainnet')).toBe('mainnet');
    }
  });

  it('is mainnet where there is no process', () => {
    vi.stubEnv(NETWORK_ENV, 'testnet');
    vi.stubGlobal('process', undefined);
    const network = resolveNetwork();
    vi.unstubAllGlobals();
    expect(network).toBe('mainnet');
  });

  it('chooses the API of the client and of the static calls', async () => {
    const answer = { api_key: 'wk_x', link: 'l', expires_at: 1 };

    vi.stubEnv(NETWORK_ENV, 'testnet');
    const env = recording(answer);
    await OutlayerClient.createExitLink({ fetch: env.fetch });
    await OutlayerClient.register({ fetch: env.fetch });
    await new OutlayerClient({ apiKey: 'wk_x', fetch: env.fetch }).listTokens();
    await expect(fetchWebhookKeys({ fetch: env.fetch })).rejects.toThrow();
    expect(env.urls.map((url) => new URL(url).origin)).toEqual([
      TESTNET,
      TESTNET,
      TESTNET,
      TESTNET,
    ]);

    // the call's own network wins over the environment, and `baseUrl` over both
    const own = recording(answer);
    await OutlayerClient.createExitLink({ network: 'mainnet', fetch: own.fetch });
    await OutlayerClient.createExitLink({ baseUrl: 'https://api.test', fetch: own.fetch });
    expect(own.urls.map((url) => new URL(url).origin)).toEqual([MAINNET, 'https://api.test']);

    // with no environment, mainnet
    vi.stubEnv(NETWORK_ENV, undefined);
    const none = recording(answer);
    await OutlayerClient.createExitLink({ fetch: none.fetch });
    expect(none.urls.map((url) => new URL(url).origin)).toEqual([MAINNET]);

    // a wrong value throws before anything is sent
    vi.stubEnv(NETWORK_ENV, 'testnet ');
    const wrong = recording(answer);
    await expect(OutlayerClient.createExitLink({ fetch: wrong.fetch })).rejects.toThrow(
      /OUTLAYER_NETWORK is "testnet "/,
    );
    expect(() => new OutlayerClient({ apiKey: 'wk_x', fetch: wrong.fetch })).toThrow(
      /OUTLAYER_NETWORK/,
    );
    expect(wrong.urls).toEqual([]);
  });

  it('chooses the API of a setup and of a wallet contract', async () => {
    vi.stubEnv(NETWORK_ENV, 'testnet');
    const setup = recording({ token: 'ab'.repeat(32), expires_at: '2027-01-01T00:00:00Z' });
    await openSetup({ apiKey: 'wk_x', fetch: setup.fetch });
    await openSetup({ apiKey: 'wk_x', network: 'mainnet', fetch: setup.fetch });
    expect(setup.urls).toEqual([
      `${TESTNET}/wallet/v1/contract/setup`,
      `${MAINNET}/wallet/v1/contract/setup`,
    ]);

    const contract = recording({ id: 'pay-1', status: 'pending' });
    const options = {
      account: 'trader.alice.near',
      key: AgentKey.fromSeed(fromHex(messages.agent_seed, 32)),
      teeKeyHash: keys.tee.key_hash,
      fetch: contract.fetch,
    };
    await new WalletContract(options).get('pay-1');
    await new WalletContract({ ...options, network: 'mainnet' }).get('pay-1');
    expect(contract.urls.map((url) => new URL(url).origin)).toEqual([TESTNET, MAINNET]);

    vi.stubEnv(NETWORK_ENV, 'Mainnet');
    expect(() => new WalletContract(options)).toThrow(/OUTLAYER_NETWORK is "Mainnet"/);
  });
});
