// Compiled by `tsc` (`npm run typecheck:tests`, the first step of `npm test`), never run.
// A field the spec gives a `default` is optional in a request: the caller may leave it out
// and the API fills it in. The README examples below are copied as they stand there.

import {
  type AgentKey,
  type LimitOrderCreateRequest,
  OutlayerClient,
  PolicyDeniedError,
  type PolicyOf,
  type SignMessageRequest,
  WalletContract,
  WalletFrozenError,
  WebhookVerificationError,
  type WithdrawRequest,
  collectSetup,
  createWebhookKeyCache,
  dropSealedKey,
  inbox,
  openSetup,
  verifyWebhook,
} from '../src/index.js';
import type { components } from '../src/types.js';

type Schemas = components['schemas'];

/** `true` when `K` is an optional key of `T`. */
type IsOptional<T, K extends keyof T> = Record<string, never> extends Pick<T, K> ? true : false;
function optional<_T extends true>(): void {}
/** The member of a deposit-intent body that names a source chain. */
type ByChain<T> = Extract<T, { chain: unknown }>;

// Every request schema with a defaulted field: the field is optional.
optional<IsOptional<WithdrawRequest, 'async'>>();
optional<IsOptional<Schemas['ConfidentialWithdrawRequest'], 'async'>>();
optional<IsOptional<Schemas['ProjectCallRequest'], 'async'>>();
optional<IsOptional<Schemas['ProjectCallRequest'], 'use_bound_identity'>>();
optional<IsOptional<Schemas['ProjectCallRequest'], 'response_format'>>();
optional<IsOptional<Schemas['PutBindingRequest'], 'kind'>>();
optional<IsOptional<LimitOrderCreateRequest, 'recipient_type'>>();
optional<IsOptional<LimitOrderCreateRequest, 'deposit_type'>>();
optional<IsOptional<SignMessageRequest, 'format'>>();
optional<IsOptional<Schemas['EvmSignMessageRequest'], 'encoding'>>();
optional<IsOptional<Schemas['SolanaSignMessageRequest'], 'encoding'>>();
// A request field that refers to a defaulted schema is optional as well.
optional<IsOptional<Schemas['TransferRequest'], 'chain'>>();
optional<IsOptional<ByChain<Schemas['DepositIntentRequest']>, 'token'>>();
optional<IsOptional<Schemas['DepositIntentRequest'], 'destination_asset'>>();
optional<IsOptional<ByChain<Schemas['ConfidentialDepositIntentRequest']>, 'token'>>();
optional<IsOptional<Schemas['ConfidentialDepositIntentRequest'], 'destination_asset'>>();
optional<IsOptional<Schemas['EncryptPolicyRequest'], 'policy_of'>>();
optional<IsOptional<Schemas['OpenPolicyRequest'], 'policy_of'>>();
optional<IsOptional<Schemas['SignPolicyRequest'], 'policy_of'>>();

// The same, as literals a caller writes.
export const requests = {
  projectCall: { input: { operation: 'quote' } } satisfies Schemas['ProjectCallRequest'],
  putBinding: { asset_account_id: 'lease.alice.near' } satisfies Schemas['PutBindingRequest'],
  limitOrder: {
    base_asset: 'nep141:wrap.near',
    quote_asset: 'nep141:usdc.near',
    side: 'sell',
    quantity: '1',
    price: '3.5',
  } satisfies LimitOrderCreateRequest,
  signMessage: { message: 'login', recipient: 'app.near' } satisfies SignMessageRequest,
  evmSignMessage: {
    chain: 'ethereum',
    message: 'hello',
  } satisfies Schemas['EvmSignMessageRequest'],
  solanaSignMessage: {
    chain: 'solana',
    message: 'hello',
  } satisfies Schemas['SolanaSignMessageRequest'],
};

export const policyOf: PolicyOf[] = ['agent', 'wallet_contract'];

export async function withdrawWithoutAsync(client: OutlayerClient): Promise<void> {
  await client.withdraw({ chain: 'near', to: 'bob.near', amount: '100' });
  await client.withdrawDryRun({ chain: 'near', to: 'bob.near', amount: '100' });
  await client.confidentialWithdraw({ chain: 'near', to: 'bob.near', amount: '100' });
  await client.confidentialWithdrawDryRun({ chain: 'near', to: 'bob.near', amount: '100' });
  await client.signMessage({ message: 'login', recipient: 'app.near' });
  await client.policy.get('wallet_contract');
}

// ---------------------------------------------------------------------------
// README examples
// ---------------------------------------------------------------------------

declare const walletId: string;
declare const key: AgentKey;
declare const teeKeyHash: string;
declare const apiKey: string;
declare const accountId: string;
declare const myWalletId: string;
declare const customFetch: typeof fetch;
declare function saveAgentKey(account: string, seed: Uint8Array, teeKeyHash: string): Promise<void>;

export async function readmeQuickstart(): Promise<void> {
  // 1. Register an anonymous wallet. The API key is shown ONCE — save it.
  const { api_key, handoff_url } = await OutlayerClient.register();
  if (!api_key) throw new Error('an anonymous registration answers its api_key');
  console.log('API key:', api_key);
  console.log('Set up policy:', handoff_url);

  // 2. Use the wallet
  const client = new OutlayerClient({ apiKey: api_key });

  const addr = await client.getAddress('near');
  console.log('NEAR address:', addr.address);

  const balance = await client.getBalance({ chain: 'near' });
  console.log('Balance:', balance.balance);

  // 3. Withdraw across chains — gasless via NEAR Intents
  const result = await client.withdraw({
    chain: 'ethereum',
    to: '0x742d35Cc6634C0532925a3b844Bc9e7595f8b4f5',
    amount: '1000000', // 1 USDT (6 decimals)
    token: 'nep141:usdt.tether-token.near',
  });

  if (result.status === 'pending_approval') {
    console.log(`Awaiting ${result.required} approvals; ${result.approved} so far.`);
  } else {
    console.log('Submitted as request', result.request_id);
  }
}

export async function readmeConfidential(client: OutlayerClient): Promise<void> {
  const shield = await client.confidentialDeposit({
    token: 'nep141:wrap.near',
    amount: '10000000000000000000000', // 0.01 wNEAR
  });
  console.log(shield.request_id);

  const intent = await client.confidentialDepositIntent({
    source_asset: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near',
    amount: '500000', // 0.5 USDC (6 decimals)
  });
  console.log('Send 0.5 USDC on Solana to:', intent.deposit_address);

  await client.confidentialWithdraw({
    chain: 'near',
    to: 'zavodil.near',
    amount: '10000000000000000000000',
    token: 'nep141:wrap.near',
  });

  const one = await client.confidentialBalance({ token: 'nep141:wrap.near' });
  if (!('balances' in one)) console.log('wNEAR (confidential):', one.balance);

  const all = await client.confidentialBalance();
  if ('balances' in all) {
    for (const b of all.balances) console.log(b.token, b.balance);
  }
}

export async function readmeSetup(): Promise<void> {
  const options = {
    apiKey: process.env.OUTLAYER_API_KEY!,
    owner: 'alice.near',
    walletId,
  };
  const setup = await openSetup(options);
  console.log(setup.url);

  const first = await collectSetup(options, setup.key);
  console.log(first?.teeKeyHash);

  const collected = await collectSetup(
    {
      ...options,
      store: async ({ account, seed, teeKeyHash }) => saveAgentKey(account, seed, teeKeyHash),
    },
    setup.key,
  );
  if (collected && !collected.sealedKeyDropped) {
    await dropSealedKey(options, setup.key);
  }
}

export async function readmeWalletContract(): Promise<void> {
  const contract = new WalletContract({
    account: 'trader.alice.near', // the wallet contract's account
    key,
    teeKeyHash, // the enclave's half is held to it
  });

  const op = { kind: 'transfer', to: 'bob.near', amount: '1000000000000000000000000' } as const;
  const state = await contract.run('pay-1', op);

  if (state.status === 'pending_approval') {
    await contract.run('pay-1', op);
  }
}

export async function readmeVault(): Promise<void> {
  const wallet = await OutlayerClient.register({ vaultId: 'vault.alice.near' });
  console.log(wallet.wallet_id);
}

export async function readmeInbox(): Promise<void> {
  const signer = inbox.walletSigner(new OutlayerClient({ apiKey, network: 'testnet' }));
  const device = await inbox.newDevice();
  const session = await inbox.signIn(
    { baseUrl: 'https://testnet-api.outlayer.ai', recipient: 'outlayer.testnet' },
    signer,
    accountId,
    device,
  );
  for (const listed of (await inbox.listTasks(session)).tasks) {
    const task = await inbox.readTask(device, listed, accountId);
    if (task.envelope.kind === 'notice') await inbox.acknowledge(session, listed.id);
  }
}

export function readmeWebhook(): (request: Request) => Promise<Response> {
  const keys = createWebhookKeyCache({ network: 'mainnet' });
  const walletIds = [myWalletId];
  const seen = new Map<string, number>();

  return async function onWebhook(request: Request): Promise<Response> {
    const rawBody = await request.text();
    let event: Awaited<ReturnType<typeof verifyWebhook>>;
    try {
      event = await verifyWebhook({ headers: request.headers, rawBody, keys, walletIds });
    } catch (e) {
      if (e instanceof WebhookVerificationError)
        return new Response('not verified', { status: 401 });
      return new Response('keys unavailable', { status: 503 });
    }
    const now = Date.now();
    for (const [id, at] of seen) if (now - at > 300_000) seen.delete(id);
    if (seen.has(event.id)) return new Response('ok');
    seen.set(event.id, now);
    return new Response('ok');
  };
}

export async function readmeErrors(client: OutlayerClient): Promise<void> {
  try {
    await client.withdraw({ chain: 'near', to: 'bob.near', amount: '100' });
  } catch (err) {
    if (err instanceof PolicyDeniedError) {
      console.log('Policy rejected:', err.message);
    } else if (err instanceof WalletFrozenError) {
      console.log('Wallet is frozen, by its owner or by its policy');
    } else {
      throw err;
    }
  }
}

export async function readmeIdempotency(client: OutlayerClient): Promise<void> {
  await client.withdraw({
    chain: 'near',
    to: 'bob.near',
    amount: '1000000000000000000000000',
    idempotencyKey: 'my-job-id-12345',
  });
}

export function readmeClientOptions(): OutlayerClient {
  return new OutlayerClient({
    apiKey: process.env.OUTLAYER_API_KEY!,
    network: 'mainnet',
    baseUrl: 'https://api.outlayer.ai',
    fetch: customFetch,
    retry: {
      maxAttempts: 5,
      initialDelayMs: 200,
      maxDelayMs: 4000,
    },
  });
}
