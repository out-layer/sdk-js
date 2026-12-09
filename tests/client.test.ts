import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  AgentConnectDeniedError,
  BadRequestError,
  DuplicateRequestError,
  type Nep413Auth,
  NotFoundError,
  OutlayerClient,
  OutlayerError,
  PolicyDeniedError,
  QuoteRefusedError,
  RateLimitedError,
  UnauthorizedError,
  WalletBusyError,
  WalletFrozenError,
} from '../src/index.js';
import { errorHandlers } from './handlers.js';
import { server } from './setup.js';

const apiKey = 'wk_test_xxx';
// The default mainnet base URL. Written out rather than imported so a silent
// change to NETWORK_BASE_URLS fails a test instead of moving every mock with it.
const BASE = 'https://api.outlayer.ai';

// ============================================================================
// Registration
// ============================================================================

describe('OutlayerClient.createExitLink', () => {
  it('asks without a key and sends the seed only when one is named', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(`${BASE}/wallet/v1/exit-link`, async ({ request }) => {
        expect(request.headers.get('authorization')).toBeNull();
        bodies.push(await request.json());
        return HttpResponse.json({
          api_key: 'wk_test',
          link: 'payload.mac',
          expires_at: 1800000000,
        });
      }),
    );
    const r = await OutlayerClient.createExitLink();
    expect(r.link).toBe('payload.mac');
    await OutlayerClient.createExitLink({ seed: 'trading' });
    expect(bodies).toEqual([{}, { seed: 'trading' }]);
  });
});

describe('OutlayerClient.register', () => {
  it('returns an API key + wallet id', async () => {
    const r = await OutlayerClient.register();
    expect(r.api_key).toMatch(/^wk_/);
    expect(r.wallet_id).toMatch(/^[0-9a-f-]{36}$/);
    // `?key=`, as the coordinator emits it — see `handoff_url` in wallet/handlers.rs.
    expect(r.handoff_url).toContain('/wallet?key=');
  });

  it('forwards vaultId to the request body', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/register`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          api_key: 'wk_test_vault_bound',
          near_account_id: '0001',
        });
      }),
    );
    await OutlayerClient.register({ vaultId: 'vault.alice.near' });
    expect(receivedBody).toEqual({ vault_id: 'vault.alice.near' });
  });

  it('respects explicit body.vault_id over vaultId convenience option', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/register`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          api_key: 'wk_test',
          near_account_id: '0001',
        });
      }),
    );
    await OutlayerClient.register({
      vaultId: 'vault.alice.near',
      body: { vault_id: 'vault.explicit.near' },
    });
    expect(receivedBody).toEqual({ vault_id: 'vault.explicit.near' });
  });

  it('uses custom baseUrl when provided', async () => {
    let receivedUrl = '';
    server.use(
      http.post('https://staging.example.com/register', ({ request }) => {
        receivedUrl = request.url;
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          api_key: 'wk_test',
          near_account_id: '0001',
        });
      }),
    );
    await OutlayerClient.register({ baseUrl: 'https://staging.example.com' });
    expect(receivedUrl).toBe('https://staging.example.com/register');
  });

  it('uses testnet base URL when network=testnet', async () => {
    let receivedUrl = '';
    server.use(
      http.post('https://testnet-api.outlayer.ai/register', ({ request }) => {
        receivedUrl = request.url;
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          api_key: 'wk_test',
          near_account_id: '0001',
        });
      }),
    );
    await OutlayerClient.register({ network: 'testnet' });
    expect(receivedUrl).toBe('https://testnet-api.outlayer.ai/register');
  });

  it('explicit baseUrl overrides network', async () => {
    let receivedUrl = '';
    server.use(
      http.post('https://custom.example.com/register', ({ request }) => {
        receivedUrl = request.url;
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          api_key: 'wk_test',
          near_account_id: '0001',
        });
      }),
    );
    await OutlayerClient.register({
      network: 'testnet',
      baseUrl: 'https://custom.example.com',
    });
    expect(receivedUrl).toBe('https://custom.example.com/register');
  });
});

describe('OutlayerClient network option', () => {
  it('targets testnet for wallet ops when network=testnet', async () => {
    let receivedUrl = '';
    server.use(
      http.get('https://testnet-api.outlayer.ai/wallet/v1/balance', ({ request }) => {
        receivedUrl = request.url;
        return HttpResponse.json({ balance: '0', token: 'NEAR', account_id: 'wallet.near' });
      }),
    );
    const client = new OutlayerClient({ apiKey, network: 'testnet' });
    await client.getBalance({ chain: 'near' });
    expect(receivedUrl).toContain('testnet-api.outlayer.ai');
  });

  it('defaults to mainnet when no network specified', async () => {
    let receivedUrl = '';
    server.use(
      http.get(`${BASE}/wallet/v1/balance`, ({ request }) => {
        receivedUrl = request.url;
        return HttpResponse.json({ balance: '0', token: 'NEAR', account_id: 'wallet.near' });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.getBalance({ chain: 'near' });
    expect(receivedUrl).toContain('api.outlayer.ai');
    expect(receivedUrl).not.toContain('testnet');
  });
});

// ============================================================================
// Wallet — read
// ============================================================================

describe('Wallet reads: getAddress', () => {
  it('derives a NEAR address', async () => {
    const client = new OutlayerClient({ apiKey });
    const r = await client.getAddress('near');
    expect(r.chain).toBe('near');
    expect(r.address).toBe('wallet.near');
    expect(r.public_key).toMatch(/^ed25519:/);
  });

  it('derives an Ethereum address', async () => {
    const client = new OutlayerClient({ apiKey });
    const r = await client.getAddress('ethereum');
    expect(r.chain).toBe('ethereum');
    expect(r.address).toMatch(/^0x/);
  });

  it('forwards the chain query parameter', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/address`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          chain: 'solana',
          address: 'sol-address',
          public_key: 'ed25519:abc',
          vault_id: null,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.getAddress('solana');
    expect(receivedQuery).toBe('?chain=solana');
  });

  it('sends Authorization header with Bearer token', async () => {
    let receivedAuth: string | null = null;
    server.use(
      http.get(`${BASE}/wallet/v1/address`, ({ request }) => {
        receivedAuth = request.headers.get('authorization');
        return HttpResponse.json({
          wallet_id: '00000000-0000-0000-0000-000000000001',
          chain: 'near',
          address: 'wallet.near',
          public_key: 'ed25519:abc',
          vault_id: null,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.getAddress('near');
    expect(receivedAuth).toBe(`Bearer ${apiKey}`);
  });
});

describe('Wallet reads: getBalance', () => {
  it('returns balance for the wallet', async () => {
    const client = new OutlayerClient({ apiKey });
    const r = await client.getBalance({ chain: 'near' });
    expect(r.balance).toBe('1000000000000000000000000');
    expect(r.token).toBe('NEAR');
  });

  it('forwards source=intents to read intents.near balance', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/balance`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({ balance: '0', token: 'NEAR', account_id: 'wallet.near' });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.getBalance({ chain: 'near', source: 'intents' });
    expect(receivedQuery).toContain('source=intents');
  });

  it('allows no chain (defaults server-side to near)', async () => {
    const client = new OutlayerClient({ apiKey });
    const r = await client.getBalance();
    expect(r.token).toBe('NEAR');
  });
});

describe('Wallet reads: listTokens', () => {
  it('returns a token catalog', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/tokens`, () => {
        return HttpResponse.json({
          tokens: [
            {
              id: 'wrap.near',
              symbol: 'wNEAR',
              chains: ['near', 'ethereum'],
              decimals: 24,
              defuse_asset_id: 'nep141:wrap.near',
            },
            {
              id: 'usdt.tether-token.near',
              symbol: 'USDT',
              chains: ['near', 'ethereum', 'solana'],
              decimals: 6,
              defuse_asset_id: 'nep141:usdt.tether-token.near',
            },
          ],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.listTokens();
    expect(r.tokens).toHaveLength(2);
    expect(r.tokens[0]?.symbol).toBe('wNEAR');
  });
});

describe('Wallet reads: getRequest', () => {
  it('fetches by id via path param', async () => {
    let receivedId = '';
    server.use(
      http.get(`${BASE}/wallet/v1/requests/:id`, ({ params }) => {
        receivedId = params.id as string;
        return HttpResponse.json({
          request_id: params.id,
          type: 'withdraw',
          status: 'success',
          result: { tx_hash: '0xabc' },
          created_at: '2026-05-20T10:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.getRequest('11111111-1111-1111-1111-111111111111');
    expect(receivedId).toBe('11111111-1111-1111-1111-111111111111');
    expect(r.status).toBe('success');
  });

  it('throws NotFoundError on 404', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/requests/:id`, () => {
        return HttpResponse.json({ error: 'request_not_found' }, { status: 404 });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.getRequest('nope')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('The nonce-0 key: trial, payment-key, sponsorship', () => {
  it('redeems a code with the bearer and answers the key', async () => {
    let auth = '';
    let sent: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/sponsorship`, async ({ request }) => {
        auth = request.headers.get('authorization') ?? '';
        sent = await request.json();
        return HttpResponse.json({
          payment_key: `a1:0:${'0'.repeat(64)}`,
          owner: 'a1',
          nonce: 0,
          allowance_usd: '100000',
          expires_at: '2027-10-03T00:00:00Z',
          sponsor: 'friend',
          project_ids: ['connectors.outlayer.near/*'],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.redeemSponsorCode('spn_abc');
    expect(auth).toBe(`Bearer ${apiKey}`);
    expect(sent).toEqual({ code: 'spn_abc' });
    expect(r.sponsor).toBe('friend');
  });

  it('reads `reason` as the code of a {error, reason, terminal} refusal', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/sponsorship`, () =>
        HttpResponse.json(
          {
            error: 'This sponsor code is not valid.',
            reason: 'sponsor_code_invalid',
            terminal: true,
          },
          { status: 404 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    const err = await client.redeemSponsorCode('spn_nope').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect((err as OutlayerError).code).toBe('sponsor_code_invalid');
    expect((err as OutlayerError).message).toBe('This sponsor code is not valid.');
  });

  it('reads the key again from GET /wallet/v1/payment-key', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/payment-key`, () =>
        HttpResponse.json({
          payment_key: 'a1:0:k',
          owner: 'a1',
          nonce: 0,
          expires_at: null,
          subscription: false,
        }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    expect((await client.getPaymentKey()).payment_key).toBe('a1:0:k');
  });
});

describe('Wallet reads: listRequests', () => {
  it('forwards filter query params', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/requests`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({ requests: [], total: 0 });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.listRequests({ type: 'withdraw', status: 'success', limit: 25, offset: 50 });
    expect(receivedQuery).toContain('type=withdraw');
    expect(receivedQuery).toContain('status=success');
    expect(receivedQuery).toContain('limit=25');
    expect(receivedQuery).toContain('offset=50');
  });
});

// ============================================================================
// Wallet — write
// ============================================================================

describe('Wallet writes: withdraw — happy path', () => {
  it('returns a request_id on success', async () => {
    const client = new OutlayerClient({ apiKey });
    const r = await client.withdraw({
      chain: 'near',
      to: 'bob.near',
      amount: '1000000000000000000000000',
    });
    expect(r.status).toBe('processing');
    expect(r.request_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns pending_approval as a value, not an error', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        return HttpResponse.json({
          request_id: '11111111-1111-1111-1111-111111111111',
          status: 'pending_approval',
          approval_id: '22222222-2222-2222-2222-222222222222',
          required: 2,
          approved: 0,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(r.status).toBe('pending_approval');
    expect(r.approval_id).toBe('22222222-2222-2222-2222-222222222222');
    expect(r.required).toBe(2);
  });
});

describe('Wallet writes: withdraw — errors', () => {
  it('throws PolicyDeniedError on 403 policy_denied', async () => {
    server.use(errorHandlers.policyDenied);
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
  });

  it('throws WalletFrozenError on 403 wallet_frozen', async () => {
    server.use(errorHandlers.walletFrozen);
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' }),
    ).rejects.toBeInstanceOf(WalletFrozenError);
  });

  it('throws RateLimitedError on 429', async () => {
    server.use(errorHandlers.rateLimited);
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe('Wallet writes: withdrawDryRun', () => {
  it('does NOT attach X-Idempotency-Key (dry-run is read-only)', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw/dry-run`, ({ request }) => {
        receivedKey = request.headers.get('idempotency-key');
        return HttpResponse.json({
          would_succeed: true,
          estimated_fee: '100',
          fee_token: 'NEAR',
          policy_check: { within_limits: true, address_allowed: true },
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.withdrawDryRun({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(r.would_succeed).toBe(true);
    expect(receivedKey).toBeNull();
  });
});

describe('Wallet writes: call', () => {
  it('forwards the contract call body', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/call`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: '33333333-3333-3333-3333-333333333333',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.call({
      receiver_id: 'wrap.near',
      method_name: 'near_deposit',
      args: {},
      deposit: '5000000000000000000000000',
    });
    expect(receivedBody).toMatchObject({
      receiver_id: 'wrap.near',
      method_name: 'near_deposit',
      deposit: '5000000000000000000000000',
    });
  });

  it('strips idempotencyKey from body before sending', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/call`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          request_id: '33333333-3333-3333-3333-333333333333',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.call({
      receiver_id: 'wrap.near',
      method_name: 'near_deposit',
      args: {},
      idempotencyKey: 'my-key',
    });
    expect(receivedBody.idempotencyKey).toBeUndefined();
  });
});

describe('Wallet writes: transfer', () => {
  it('forwards transfer body with default near chain', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/transfer`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: '44444444-4444-4444-4444-444444444444',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.transfer({ receiver_id: 'bob.near', amount: '1' });
    expect(receivedBody).toMatchObject({ receiver_id: 'bob.near', amount: '1' });
  });
});

describe('Wallet writes: intentsDeposit', () => {
  it('forwards token + amount', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/deposit`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: '55555555-5555-5555-5555-555555555555',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.intentsDeposit({ token: 'wrap.near', amount: '1000' });
    expect(receivedBody).toMatchObject({ token: 'wrap.near', amount: '1000' });
  });
});

describe('Wallet writes: swap + swapQuote', () => {
  it('swap returns amount_out + intent_hash', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/swap`, () => {
        return HttpResponse.json({
          request_id: '66666666-6666-6666-6666-666666666666',
          status: 'success',
          amount_out: '950000',
          intent_hash: 'intent-abc',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.swap({
      token_in: 'nep141:wrap.near',
      token_out: 'nep141:usdt.tether-token.near',
      amount_in: '1000000000000000000000000',
    });
    expect(r.amount_out).toBe('950000');
    expect(r.intent_hash).toBe('intent-abc');
  });

  it('swapQuote does NOT attach X-Idempotency-Key', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/swap/quote`, ({ request }) => {
        receivedKey = request.headers.get('idempotency-key');
        return HttpResponse.json({
          amount_out: '950000',
          min_amount_out: '940000',
          time_estimate_seconds: 10,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.swapQuote({
      token_in: 'nep141:wrap.near',
      token_out: 'nep141:usdt.tether-token.near',
      amount_in: '1000',
    });
    expect(receivedKey).toBeNull();
  });
});

describe('Wallet writes: exact output, floors and quote refusals', () => {
  it('withdraw sends amount_out + max_amount_in as given, and no amount', async () => {
    let received: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, async ({ request }) => {
        received = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          request_id: '77777777-7777-7777-7777-777777777777',
          status: 'processing',
          poll_url: '/wallet/v1/requests/77777777-7777-7777-7777-777777777777',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.withdraw({
      chain: 'solana',
      to: 'So1anaRecipient',
      token: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
      amount_out: '300000',
      max_amount_in: '500000',
      async: true,
    });
    expect(received).toEqual({
      chain: 'solana',
      to: 'So1anaRecipient',
      token: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
      amount_out: '300000',
      max_amount_in: '500000',
      async: true,
    });
  });

  it('withdrawDryRun returns the bridge quote as fields', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw/dry-run`, () =>
        HttpResponse.json({
          would_succeed: true,
          message: 'Bridge quote: 486272 in → 300000 out (min 300000) as nep141:sol-…, ETA ~7s',
          amount_in: '486272',
          min_amount_in: '483241',
          amount_out: '300000',
          min_amount_out: '300000',
          withdraw_fee: '183178',
          refund_fee: '0',
          time_estimate_seconds: 7,
          policy_check: { within_limits: true, address_allowed: true },
        }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.withdrawDryRun({
      chain: 'solana',
      to: 'So1anaRecipient',
      token: 'nep141:usdc',
      amount_out: '300000',
      max_amount_in: '500000',
    });
    expect(r.would_succeed).toBe(true);
    expect([r.amount_in, r.min_amount_in, r.withdraw_fee]).toEqual(['486272', '483241', '183178']);
  });

  it('a floor the quote does not guarantee is a QuoteRefusedError with the quoted figure', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/swap`, () =>
        HttpResponse.json(
          {
            error: 'below_min_amount_out',
            message:
              'The quote guarantees 115426, less than min_amount_out (116592); nothing was signed.',
            min_amount_out: '116592',
            quoted_min_amount_out: '115426',
          },
          { status: 400 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey, maxRetries: 0 });
    await expect(
      client.swap({
        token_in: 'nep141:a',
        token_out: 'nep141:b',
        amount_in: '300000',
        min_amount_out: '116592',
      }),
    ).rejects.toSatisfy((e: unknown) => {
      const err = e as QuoteRefusedError;
      expect(err).toBeInstanceOf(QuoteRefusedError);
      expect([err.code, err.quoted, err.bound]).toEqual([
        'below_min_amount_out',
        '115426',
        '116592',
      ]);
      return true;
    });
  });

  it('an exact output over its ceiling is a QuoteRefusedError with the input the quote needs', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () =>
        HttpResponse.json(
          {
            error: 'above_max_amount_in',
            message:
              'The quote needs 486272 in, more than max_amount_in (480000); nothing was signed.',
            max_amount_in: '480000',
            quoted_amount_in: '486272',
          },
          { status: 400 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey, maxRetries: 0 });
    await expect(
      client.withdraw({
        chain: 'solana',
        to: 'x',
        token: 'nep141:usdc',
        amount_out: '300000',
        max_amount_in: '480000',
      }),
    ).rejects.toSatisfy((e: unknown) => {
      const err = e as QuoteRefusedError;
      expect(err).toBeInstanceOf(QuoteRefusedError);
      expect([err.code, err.quoted, err.bound]).toEqual([
        'above_max_amount_in',
        '486272',
        '480000',
      ]);
      return true;
    });
  });
});

describe('Wallet: cross-chain deposit (via 1Click / NEAR Intents)', () => {
  it('intentsDepositCrossChain posts chain/amount/token and returns a deposit address', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/deposit/cross-chain`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          intent_id: 'int-1',
          deposit_address: '0xDEADBEEF',
          amount: '5000000',
          amount_out: '4999490',
          min_amount_out: '4949495',
          expires_at: '2026-05-24T00:00:00Z',
          estimated_time_secs: 45,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.intentsDepositCrossChain({
      chain: 'ethereum',
      amount: '5000000',
      token: 'USDC',
    });
    expect(receivedBody).toEqual({ chain: 'ethereum', amount: '5000000', token: 'USDC' });
    expect(r.deposit_address).toBe('0xDEADBEEF');
    expect(r.intent_id).toBe('int-1');
  });

  it('getCrossChainDepositStatus passes intentId as the id query param', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/intents/deposit/cross-chain/status`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({
          intent_id: 'int-1',
          status: 'success',
          amount: '5000000',
          deposit_address: '0xDEADBEEF',
          created_at: '2026-05-20T10:00:00Z',
          result: { amountOut: '4999490' },
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.getCrossChainDepositStatus('int-1');
    expect(receivedQuery).toContain('id=int-1');
    expect(r.status).toBe('success');
  });

  it('listCrossChainDeposits returns an array and forwards limit/offset', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/intents/deposit/cross-chain/list`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json([
          {
            intent_id: 'int-1',
            status: 'success',
            amount: '5000000',
            deposit_address: '0xDEADBEEF',
            created_at: '2026-05-20T10:00:00Z',
          },
          {
            intent_id: 'int-2',
            status: 'pending',
            amount: '1000000',
            deposit_address: '0xC0FFEE',
            created_at: '2026-05-21T10:00:00Z',
          },
        ]);
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.listCrossChainDeposits({ limit: 10, offset: 5 });
    expect(receivedQuery).toContain('limit=10');
    expect(receivedQuery).toContain('offset=5');
    expect(r).toHaveLength(2);
    expect(r[0]?.intent_id).toBe('int-1');
  });

  // Deprecated aliases must still work — they delegate to the canonical
  // methods, so they hit the canonical paths.
  it('createDepositIntent (deprecated alias) delegates to the canonical path', async () => {
    let hit = false;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/deposit/cross-chain`, async () => {
        hit = true;
        return HttpResponse.json({
          intent_id: 'int-1',
          deposit_address: '0xDEADBEEF',
          amount: '5000000',
          amount_out: '4999490',
          min_amount_out: '4949495',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.createDepositIntent({
      chain: 'ethereum',
      amount: '5000000',
      token: 'USDC',
    });
    expect(hit).toBe(true);
    expect(r.intent_id).toBe('int-1');
  });

  it('getDepositStatus (deprecated alias) delegates to the canonical path', async () => {
    let hit = false;
    server.use(
      http.get(`${BASE}/wallet/v1/intents/deposit/cross-chain/status`, () => {
        hit = true;
        return HttpResponse.json({
          intent_id: 'int-1',
          status: 'success',
          amount: '5000000',
          deposit_address: '0xDEADBEEF',
          created_at: '2026-05-20T10:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.getDepositStatus('int-1');
    expect(hit).toBe(true);
    expect(r.status).toBe('success');
  });

  it('listDeposits (deprecated alias) delegates to the canonical path', async () => {
    let hit = false;
    server.use(
      http.get(`${BASE}/wallet/v1/intents/deposit/cross-chain/list`, () => {
        hit = true;
        return HttpResponse.json([
          {
            intent_id: 'int-1',
            status: 'success',
            amount: '5000000',
            deposit_address: '0xDEADBEEF',
            created_at: '2026-05-20T10:00:00Z',
          },
        ]);
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.listDeposits();
    expect(hit).toBe(true);
    expect(r).toHaveLength(1);
  });
});

// ============================================================================
// Payment checks (agent-to-agent gasless payments)
// ============================================================================

describe('Payment checks: create', () => {
  it('forwards token/amount/memo and returns check_id + check_key', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/create`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          check_id: '3a2b1c0d-4e5f-6a7b-8c9d-0e1f2a3b4c5d',
          check_key: '9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a',
          token: 'nep141:wrap.near',
          amount: '1000000',
          memo: 'coffee',
          created_at: '2026-05-20T10:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.createPaymentCheck({
      token: 'nep141:wrap.near',
      amount: '1000000',
      memo: 'coffee',
    });
    expect(receivedBody).toMatchObject({ token: 'nep141:wrap.near', amount: '1000000' });
    expect(r.check_id).toBe('3a2b1c0d-4e5f-6a7b-8c9d-0e1f2a3b4c5d');
    expect(r.check_key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('auto-attaches an X-Idempotency-Key and strips idempotencyKey from body', async () => {
    let receivedKey: string | null = null;
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/create`, async ({ request }) => {
        receivedKey = request.headers.get('X-Idempotency-Key');
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          check_id: 'c1',
          check_key: 'aa',
          token: 'nep141:wrap.near',
          amount: '1',
          created_at: '2026-05-20T10:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.createPaymentCheck({
      token: 'nep141:wrap.near',
      amount: '1',
      idempotencyKey: 'check-key-1',
    });
    expect(receivedKey).toBe('check-key-1');
    expect(receivedBody.idempotencyKey).toBeUndefined();
  });

  it('throws PolicyDeniedError on 403 (payment_check capability denied)', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/create`, () => {
        return HttpResponse.json(
          { error: 'policy_denied', message: 'payment_check not permitted' },
          { status: 403 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.createPaymentCheck({ token: 'nep141:wrap.near', amount: '1' }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
  });
});

describe('Payment checks: batchCreate', () => {
  it('forwards the checks array and returns created checks', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/batch-create`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          checks: [
            {
              check_id: 'c1',
              check_key: 'aa',
              token: 'nep141:wrap.near',
              amount: '1000000',
              created_at: '2026-05-20T10:00:00Z',
            },
            {
              check_id: 'c2',
              check_key: 'bb',
              token: 'nep141:wrap.near',
              amount: '2000000',
              created_at: '2026-05-20T10:00:00Z',
            },
          ],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.batchCreatePaymentChecks({
      checks: [
        { token: 'nep141:wrap.near', amount: '1000000' },
        { token: 'nep141:wrap.near', amount: '2000000' },
      ],
    });
    expect(receivedBody).toMatchObject({ checks: [{ amount: '1000000' }, { amount: '2000000' }] });
    expect(r.checks).toHaveLength(2);
    expect(r.checks[1]?.check_id).toBe('c2');
  });
});

describe('Payment checks: claim', () => {
  it('forwards check_key + partial amount and returns amount_claimed/remaining', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/claim`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          token: 'nep141:wrap.near',
          amount_claimed: '400000',
          remaining: '600000',
          claimed_at: '2026-05-20T11:00:00Z',
          intent_hash: 'intent-claim',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.claimPaymentCheck({ check_key: 'aa', amount: '400000' });
    expect(receivedBody).toEqual({ check_key: 'aa', amount: '400000' });
    expect(r.amount_claimed).toBe('400000');
    expect(r.remaining).toBe('600000');
  });

  it('attaches an X-Idempotency-Key, so a retried claim answers duplicate rather than claiming again', async () => {
    let receivedKey: string | null = null;
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/claim`, async ({ request }) => {
        receivedKey = request.headers.get('X-Idempotency-Key');
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: 'req-claim',
          status: 'claimed',
          token: 'nep141:wrap.near',
          amount_claimed: '1000000',
          remaining: '0',
          claimed_at: '2026-05-20T11:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.claimPaymentCheck({ check_key: 'aa', idempotencyKey: 'claim-1' });
    expect(receivedKey).toBe('claim-1');
    expect(receivedBody).toEqual({ check_key: 'aa' });
  });

  it('returns processing with a poll_url as an answer, not an error', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/claim`, () =>
        HttpResponse.json({
          request_id: 'req-claim',
          status: 'processing',
          token: 'nep141:wrap.near',
          amount_claimed: '400000',
          poll_url: '/wallet/v1/requests/req-claim',
        }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.claimPaymentCheck({ check_key: 'aa', amount: '400000' });
    expect(r.status).toBe('processing');
    expect(r.poll_url).toBe('/wallet/v1/requests/req-claim');
    expect(r.remaining).toBeUndefined();
  });

  it('throws BadRequestError when the check is already claimed', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/claim`, () => {
        return HttpResponse.json(
          { error: 'bad_request', message: 'Check already claimed' },
          { status: 400 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.claimPaymentCheck({ check_key: 'aa' })).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });
});

describe('Payment checks: reclaim', () => {
  it('forwards check_id and returns amount_reclaimed/remaining', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/reclaim`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          token: 'nep141:wrap.near',
          amount_reclaimed: '1000000',
          remaining: '0',
          reclaimed_at: '2026-05-20T12:00:00Z',
          intent_hash: 'intent-reclaim',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.reclaimPaymentCheck({ check_id: 'c1' });
    expect(receivedBody).toEqual({ check_id: 'c1' });
    expect(r.amount_reclaimed).toBe('1000000');
    expect(r.remaining).toBe('0');
  });
});

describe('Payment checks: status + list', () => {
  it('getPaymentCheckStatus passes check_id as a query param', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/payment-check/status`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({
          check_id: 'c1',
          token: 'nep141:wrap.near',
          amount: '1000000',
          claimed_amount: '0',
          reclaimed_amount: '0',
          status: 'unclaimed',
          created_at: '2026-05-20T10:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.getPaymentCheckStatus('c1');
    expect(receivedQuery).toContain('check_id=c1');
    expect(r.status).toBe('unclaimed');
  });

  it('listPaymentChecks forwards status/limit/offset and returns checks', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/payment-check/list`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({
          checks: [
            {
              check_id: 'c1',
              token: 'nep141:wrap.near',
              amount: '1000000',
              claimed_amount: '0',
              reclaimed_amount: '0',
              status: 'unclaimed',
              created_at: '2026-05-20T10:00:00Z',
            },
          ],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.listPaymentChecks({ status: 'unclaimed', limit: 10, offset: 0 });
    expect(receivedQuery).toContain('status=unclaimed');
    expect(receivedQuery).toContain('limit=10');
    expect(r.checks).toHaveLength(1);
  });
});

describe('Payment checks: peek', () => {
  it('forwards check_key and returns the live balance + metadata', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/peek`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          token: 'nep141:wrap.near',
          balance: '1000000',
          memo: 'coffee',
          status: 'unclaimed',
          expires_at: '2026-05-21T10:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.peekPaymentCheck({ check_key: 'aa' });
    expect(receivedBody).toEqual({ check_key: 'aa' });
    expect(r.balance).toBe('1000000');
    expect(r.status).toBe('unclaimed');
  });

  it('throws BadRequestError when no check exists for the key', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/payment-check/peek`, () => {
        return HttpResponse.json(
          { error: 'bad_request', message: 'No payment check found for this key' },
          { status: 400 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.peekPaymentCheck({ check_key: 'zz' })).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });
});

describe('Wallet writes: signMessage', () => {
  it('defaults to NEP-413 format and returns signature', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/sign-message`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          account_id: 'wallet.near',
          signature: 'sig-base64',
          signature_base64: 'sig-base64',
          public_key: 'ed25519:abc',
          nonce: 'nonce-base64',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.signMessage({
      message: 'login:myapp:1716200000',
      recipient: 'myapp.example',
    });
    expect(receivedBody.message).toBe('login:myapp:1716200000');
    expect(r.signature).toBe('sig-base64');
  });
});

// ============================================================================
// Sub-namespaces
// ============================================================================

describe('client.policy', () => {
  it('get() returns the current policy', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/policy`, () => {
        return HttpResponse.json({
          wallet_id: 'w1',
          controller: 'alice.near',
          frozen: false,
          rules: { limits: { daily: { '*': '100' } } },
          usage: { daily: { '*': '20' } },
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const p = await client.policy.get();
    expect(p.controller).toBe('alice.near');
    expect(p.frozen).toBe(false);
    expect(p.rules?.limits?.daily?.['*']).toBe('100');
  });

  it('open() POSTs the ciphertext and returns the plaintext with the statement', async () => {
    let receivedBody: unknown = null;
    const answer = {
      policy_json: '{"version":1}',
      keystore_public_key: 'ed25519:keystore',
      policy_statement_signature: 'ab'.repeat(64),
    };
    server.use(
      http.post(`${BASE}/wallet/v1/open-policy`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json(answer);
      }),
    );
    const client = new OutlayerClient({ apiKey });
    expect(await client.policy.open('AAAA')).toEqual(answer);
    expect(receivedBody).toEqual({ encrypted_data: 'AAAA', policy_of: 'agent' });
    await client.policy.open('AAAA', 'wallet_contract');
    expect(receivedBody).toEqual({ encrypted_data: 'AAAA', policy_of: 'wallet_contract' });
  });

  it('encrypt() POSTs rules and returns encrypted blob', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/encrypt-policy`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          encrypted_base64: 'AAAA',
          wallet_pubkey: 'ed25519:abc',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.policy.encrypt({
      wallet_id: 'w1',
      rules: { rate_limit: { max_per_hour: 60 } },
    });
    expect(r.encrypted_base64).toBe('AAAA');
    expect(receivedBody).toMatchObject({ wallet_id: 'w1' });
  });

  // `caller` is asserted as well as `encrypted_data`, because it is SIGNED:
  // the coordinator refuses the request without it, and a signature made for
  // the wrong account is refused on chain. Dropping it silently is exactly what
  // this test used to allow — it called sign() with one argument, the missing
  // field vanished from the JSON, and the assertion still matched.
  it('sign() sends the encrypted data and the account that will submit it', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/sign-policy`, async ({ request }) => {
        receivedBody = await request.json();
        const asked = receivedBody as { unfreeze: boolean; policy_of: string };
        return HttpResponse.json({
          signature_hex: 'deadbeef',
          public_key_hex: 'abc',
          unfreeze: asked.unfreeze,
          policy_of: asked.policy_of,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.policy.sign('AAAA', 'alice.testnet');
    expect(receivedBody).toEqual({
      encrypted_data: 'AAAA',
      caller: 'alice.testnet',
      unfreeze: false,
      policy_of: 'agent',
    });
    expect(r.signature_hex).toBe('deadbeef');
    await client.policy.sign('AAAA', 'alice.testnet', { unfreeze: true, policyOf: 'wallet_contract' });
    expect(receivedBody).toEqual({
      encrypted_data: 'AAAA',
      caller: 'alice.testnet',
      unfreeze: true,
      policy_of: 'wallet_contract',
    });
  });

  it('sign() refuses an answer for the other policy', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/sign-policy`, () =>
        HttpResponse.json({ signature_hex: 'deadbeef', public_key_hex: 'abc', unfreeze: false, policy_of: 'agent' }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.policy.sign('AAAA', 'alice.testnet', { policyOf: 'wallet_contract' })).rejects.toThrow(
      /answered the agent policy, but wallet_contract was asked/,
    );
  });

  it('sign() refuses an answer that is both signed and held, or neither', async () => {
    const client = new OutlayerClient({ apiKey });
    for (const answer of [
      {
        status: 'x',
        request_data: { unfreeze: false },
        signature_hex: 'deadbeef',
        public_key_hex: 'abc',
        unfreeze: true,
      },
      {
        status: 'pending_approval',
        request_data: { unfreeze: false },
        signature_hex: 'deadbeef',
        unfreeze: true,
      },
    ]) {
      server.use(http.post(`${BASE}/wallet/v1/sign-policy`, () => HttpResponse.json(answer)));
      await expect(client.policy.sign('AAAA', 'alice.testnet')).rejects.toThrow(
        /neither a signed write nor one held/,
      );
    }
  });

  it('sign() refuses an answer whose unfreeze is not the one asked', async () => {
    const client = new OutlayerClient({ apiKey });
    for (const answer of [
      { signature_hex: 'deadbeef', public_key_hex: 'abc', unfreeze: true },
      { signature_hex: 'deadbeef', public_key_hex: 'abc' },
      {
        status: 'pending_approval',
        approval_id: 'a',
        request_id: 'r',
        request_hash: 'h',
        required_approvals: 2,
        request_data: { unfreeze: true },
      },
    ]) {
      server.use(http.post(`${BASE}/wallet/v1/sign-policy`, () => HttpResponse.json(answer)));
      await expect(client.policy.sign('AAAA', 'alice.testnet')).rejects.toThrow(
        /answered unfreeze .* but false was asked/,
      );
    }
  });

  it('invalidateCache() POSTs wallet_id and resolves to undefined', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/invalidate-cache`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.policy.invalidateCache('w1');
    expect(receivedBody).toEqual({ wallet_id: 'w1' });
    expect(r).toBeUndefined();
  });
});

describe('client.approvals', () => {
  it('listPending() returns approvals array', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/pending_approvals`, () => {
        return HttpResponse.json({
          approvals: [
            {
              approval_id: 'a1',
              request_id: 'r1',
              type: 'withdraw',
              request_data: { to: 'bob.near', amount: '100' },
              required: 2,
              approved: 0,
              expires_at: '2026-05-21T00:00:00Z',
            },
          ],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.approvals.listPending();
    expect(r.approvals).toHaveLength(1);
    expect(r.approvals[0]?.approval_id).toBe('a1');
  });

  it('approve() puts NEP-413 auth in body, id in path', async () => {
    let receivedBody: unknown = null;
    let receivedPath = '';
    server.use(
      http.post(`${BASE}/wallet/v1/approve/:id`, async ({ request, params }) => {
        receivedBody = await request.json();
        receivedPath = params.id as string;
        return HttpResponse.json({
          approval_id: params.id,
          status: 'pending',
          approved: 1,
          required: 2,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const auth: Nep413Auth = {
      signature: 'sig',
      public_key: 'pk',
      account_id: 'alice.near',
      nonce: 'nonce',
    };
    const r = await client.approvals.approve('a1', auth);
    expect(receivedPath).toBe('a1');
    expect(receivedBody).toEqual(auth);
    expect(r.approved).toBe(1);
  });

  it('reject() with no reason omits the field', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/reject/:id`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          approval_id: 'a1',
          status: 'rejected',
          approved: 0,
          required: 2,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.approvals.reject('a1', {
      signature: 'sig',
      public_key: 'pk',
      account_id: 'alice.near',
      nonce: 'nonce',
    });
    expect(receivedBody.reason).toBeUndefined();
  });

  it('reject() with reason includes it in body', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/reject/:id`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          approval_id: 'a1',
          status: 'rejected',
          approved: 0,
          required: 2,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.approvals.reject(
      'a1',
      {
        signature: 'sig',
        public_key: 'pk',
        account_id: 'alice.near',
        nonce: 'nonce',
      },
      'destination not in allowlist',
    );
    expect(receivedBody.reason).toBe('destination not in allowlist');
  });
});

describe('client.audit', () => {
  it('list() returns events', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/audit`, () => {
        return HttpResponse.json({
          events: [
            {
              type: 'withdraw_submitted',
              request_id: 'r1',
              status: 'success',
              details: { amount: '100' },
              at: '2026-05-20T10:00:00Z',
            },
          ],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.audit.list({ limit: 10 });
    expect(r.events).toHaveLength(1);
    expect(r.events[0]?.type).toBe('withdraw_submitted');
  });

  it('list() forwards limit/offset query params', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/audit`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({ events: [] });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.audit.list({ limit: 25, offset: 100 });
    expect(receivedQuery).toContain('limit=25');
    expect(receivedQuery).toContain('offset=100');
  });
});

// ============================================================================
// Error mapping
// ============================================================================

describe('Error mapping', () => {
  it('401 missing_auth → UnauthorizedError', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/balance`, () => {
        return HttpResponse.json({ error: 'missing_auth' }, { status: 401 });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.getBalance()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('401 invalid_api_key → UnauthorizedError', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/balance`, () => {
        return HttpResponse.json({ error: 'invalid_api_key' }, { status: 401 });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.getBalance()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('400 invalid_address → BadRequestError', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        return HttpResponse.json(
          { error: 'invalid_address', message: 'not a valid eth address' },
          { status: 400 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.withdraw({ chain: 'ethereum', to: 'oops', amount: '1' }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('400 insufficient_balance → BadRequestError with message', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        return HttpResponse.json(
          { error: 'insufficient_balance', message: 'need 100, have 50' },
          { status: 400 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    try {
      await client.withdraw({ chain: 'near', to: 'bob.near', amount: '100' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestError);
      expect((e as BadRequestError).code).toBe('insufficient_balance');
      expect((e as BadRequestError).message).toContain('need 100');
    }
  });

  it('unknown error code falls back to OutlayerError base class', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        return HttpResponse.json({ error: 'mystery_code', message: 'unhandled' }, { status: 418 });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    try {
      await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(OutlayerError);
      expect(e).not.toBeInstanceOf(PolicyDeniedError);
      expect((e as OutlayerError).status).toBe(418);
    }
  });

  it('carries code, status, message on all errors', async () => {
    server.use(errorHandlers.policyDenied);
    const client = new OutlayerClient({ apiKey });
    try {
      await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
      throw new Error('should have thrown');
    } catch (e) {
      const err = e as OutlayerError;
      expect(err.code).toBe('policy_denied');
      expect(err.status).toBe(403);
      expect(err.message).toContain('daily limit');
    }
  });
});

// ============================================================================
// Retry / network behavior
// ============================================================================

describe('Retry behavior', () => {
  it('retries on 500 and succeeds on second attempt', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        calls++;
        if (calls === 1) {
          return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
        }
        return HttpResponse.json({
          request_id: '22222222-2222-2222-2222-222222222222',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 3, initialDelayMs: 1, maxDelayMs: 10 },
    });
    const r = await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(r.status).toBe('processing');
    expect(calls).toBe(2);
  });

  it('exhausts retries on persistent 500 and throws', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        calls++;
        return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 3, initialDelayMs: 1, maxDelayMs: 10 },
    });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' }),
    ).rejects.toBeInstanceOf(OutlayerError);
    expect(calls).toBe(3);
  });

  it('does NOT retry on 403 (policy_denied)', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        calls++;
        return HttpResponse.json({ error: 'policy_denied' }, { status: 403 });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 3, initialDelayMs: 1, maxDelayMs: 10 },
    });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
    expect(calls).toBe(1);
  });

  it('respects maxAttempts: 1 (no retry on 500)', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        calls++;
        return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 1, initialDelayMs: 1, maxDelayMs: 10 },
    });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' }),
    ).rejects.toBeInstanceOf(OutlayerError);
    expect(calls).toBe(1);
  });

  it('wraps network error into OutlayerError with code "network_error"', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        return HttpResponse.error(); // Simulates a network failure
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 5 },
    });
    try {
      await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(OutlayerError);
      expect((e as OutlayerError).code).toBe('network_error');
    }
  });
});

// ============================================================================
// Idempotency
// ============================================================================

describe('X-Idempotency-Key', () => {
  it('attaches an X-Idempotency-Key header on writes', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, ({ request }) => {
        receivedKey = request.headers.get('X-Idempotency-Key');
        return HttpResponse.json({
          request_id: '33333333-3333-3333-3333-333333333333',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(receivedKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends the SAME auto-generated key on every retry of one operation', async () => {
    // A key minted per attempt would make a retried write a new request: the
    // server could not tell it from a second order, withdrawal or transfer.
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, ({ request }) => {
        keys.push(request.headers.get('X-Idempotency-Key'));
        if (keys.length === 1) {
          return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
        }
        return HttpResponse.json({
          request_id: '33333333-3333-3333-3333-333333333333',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey, retry: { initialDelayMs: 1, maxDelayMs: 2 } });
    await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    // …and a second operation gets a key of its own.
    await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('respects a user-supplied X-Idempotency-Key', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, ({ request }) => {
        receivedKey = request.headers.get('X-Idempotency-Key');
        return HttpResponse.json({
          request_id: '44444444-4444-4444-4444-444444444444',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.withdraw({
      chain: 'near',
      to: 'bob.near',
      amount: '1',
      idempotencyKey: 'my-job-12345',
    });
    expect(receivedKey).toBe('my-job-12345');
  });

  it('does NOT attach X-Idempotency-Key on GET requests', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.get(`${BASE}/wallet/v1/balance`, ({ request }) => {
        receivedKey = request.headers.get('idempotency-key');
        return HttpResponse.json({ balance: '0', token: 'NEAR', account_id: 'wallet.near' });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.getBalance();
    expect(receivedKey).toBeNull();
  });
});

// ============================================================================
// Confidential Intents (Defuse confidential shard)
// ============================================================================

describe('Confidential Intents: confidentialShield (SHIELD)', () => {
  it('forwards token + amount and returns a ConfidentialOpResponse', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/shield`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: 'aaaaaaaa-0000-0000-0000-000000000001',
          status: 'pending_deposit',
          intent_hash: 'cintent-shield',
          deposit_address: 'hop-addr-1',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialShield({
      token: 'nep141:wrap.near',
      amount: '10000000000000000000000',
    });
    expect(receivedBody).toEqual({
      token: 'nep141:wrap.near',
      amount: '10000000000000000000000',
    });
    expect(r.status).toBe('pending_deposit');
    expect(r.request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.intent_hash).toBe('cintent-shield');
  });

  it('auto-attaches an X-Idempotency-Key header', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/shield`, ({ request }) => {
        receivedKey = request.headers.get('X-Idempotency-Key');
        return HttpResponse.json({
          request_id: 'aaaaaaaa-0000-0000-0000-000000000002',
          status: 'pending_deposit',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.confidentialShield({ token: 'nep141:wrap.near', amount: '1' });
    expect(receivedKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('strips idempotencyKey from the request body', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/shield`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          request_id: 'aaaaaaaa-0000-0000-0000-000000000003',
          status: 'pending_deposit',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.confidentialShield({
      token: 'nep141:wrap.near',
      amount: '1',
      idempotencyKey: 'shield-key',
    });
    expect(receivedBody.idempotencyKey).toBeUndefined();
  });

  it('throws OutlayerError with code confidential_unavailable on 503', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/shield`, () => {
        return HttpResponse.json({ error: 'confidential_unavailable' }, { status: 503 });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 1, initialDelayMs: 1, maxDelayMs: 10 },
    });
    try {
      await client.confidentialShield({ token: 'nep141:wrap.near', amount: '1' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(OutlayerError);
      expect((e as OutlayerError).code).toBe('confidential_unavailable');
      expect((e as OutlayerError).status).toBe(503);
    }
  });

  // Deprecated alias delegates to the canonical /confidential/shield path.
  it('confidentialDeposit (deprecated alias) delegates to the canonical path', async () => {
    let hit = false;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/shield`, () => {
        hit = true;
        return HttpResponse.json({
          request_id: 'aaaaaaaa-0000-0000-0000-000000000004',
          status: 'pending_deposit',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialDeposit({ token: 'nep141:wrap.near', amount: '1' });
    expect(hit).toBe(true);
    expect(r.status).toBe('pending_deposit');
  });
});

describe('Confidential Intents: confidentialUnshield', () => {
  it('forwards token + amount and returns a ConfidentialOpResponse', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/unshield`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: 'bbbbbbbb-0000-0000-0000-000000000001',
          status: 'pending_deposit',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialUnshield({ token: 'nep141:wrap.near', amount: '500' });
    expect(receivedBody).toEqual({ token: 'nep141:wrap.near', amount: '500' });
    expect(r.status).toBe('pending_deposit');
  });

  it('throws OutlayerError with code confidential_jwt_expired on 502', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/unshield`, () => {
        return HttpResponse.json({ error: 'confidential_jwt_expired' }, { status: 502 });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 1, initialDelayMs: 1, maxDelayMs: 10 },
    });
    try {
      await client.confidentialUnshield({ token: 'nep141:wrap.near', amount: '1' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(OutlayerError);
      expect((e as OutlayerError).code).toBe('confidential_jwt_expired');
      expect((e as OutlayerError).status).toBe(502);
    }
  });
});

describe('Confidential Intents: confidentialWithdraw', () => {
  it('returns a ConfidentialOpResponse (intent_hash / deposit_address, no tx_hash)', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/withdraw`, () => {
        return HttpResponse.json({
          request_id: 'cccccccc-0000-0000-0000-000000000001',
          status: 'processing',
          intent_hash: 'cintent-wd',
          deposit_address: 'hop-addr-wd',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialWithdraw({
      chain: 'solana',
      to: 'Esf7JS1sM46vEHtk75ik7N7UD5FJ13TXVKGWEd2kksiw',
      amount: '500000',
      token: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near',
    });
    expect(r.status).toBe('processing');
    expect(r.deposit_address).toBe('hop-addr-wd');
  });

  it('passes chain="near" through (native NEAR delivery, not rejected)', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/withdraw`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          request_id: 'cccccccc-0000-0000-0000-000000000002',
          status: 'pending_deposit',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialWithdraw({
      chain: 'near',
      to: 'zavodil.near',
      amount: '10000000000000000000000',
      token: 'nep141:wrap.near',
    });
    expect(receivedBody.chain).toBe('near');
    expect(receivedBody.to).toBe('zavodil.near');
    expect(r.status).toBe('pending_deposit');
  });

  it('respects a user-supplied X-Idempotency-Key', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/withdraw`, ({ request }) => {
        receivedKey = request.headers.get('X-Idempotency-Key');
        return HttpResponse.json({
          request_id: 'cccccccc-0000-0000-0000-000000000003',
          status: 'processing',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.confidentialWithdraw({
      chain: 'near',
      to: 'bob.near',
      amount: '1',
      token: 'nep141:wrap.near',
      idempotencyKey: 'wd-job-1',
    });
    expect(receivedKey).toBe('wd-job-1');
  });

  it('throws PolicyDeniedError on 403 (same policy engine as public withdraw)', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/withdraw`, () => {
        return HttpResponse.json(
          { error: 'policy_denied', message: 'address not whitelisted' },
          { status: 403 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.confidentialWithdraw({
        chain: 'solana',
        to: 'x',
        amount: '1',
        token: 'nep141:wrap.near',
      }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
  });
});

describe('Confidential Intents: confidentialWithdrawDryRun', () => {
  it('returns a quote and does NOT attach X-Idempotency-Key', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/withdraw/dry-run`, ({ request }) => {
        receivedKey = request.headers.get('idempotency-key');
        return HttpResponse.json({
          amount_out: '498000',
          min_amount_out: '495000',
          time_estimate_seconds: 30,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialWithdrawDryRun({
      chain: 'solana',
      to: 'x',
      amount: '500000',
      token: 'nep141:wrap.near',
    });
    expect(r.amount_out).toBe('498000');
    expect(receivedKey).toBeNull();
  });

  it('throws BadRequestError on 400 bad_request', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/withdraw/dry-run`, () => {
        return HttpResponse.json(
          { error: 'bad_request', message: 'missing token' },
          { status: 400 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.confidentialWithdrawDryRun({
        chain: 'solana',
        to: 'x',
        amount: '1',
        token: 'nep141:wrap.near',
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('Confidential Intents: confidentialTransfer', () => {
  it('forwards to + amount + token and returns a ConfidentialOpResponse', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/transfer`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: 'dddddddd-0000-0000-0000-000000000001',
          status: 'success',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialTransfer({
      to: '950c134ec86a21a8525d16d1dbae79258b923cabdaa8d32da284d931f74bdcb2',
      amount: '1000000',
      token: 'nep141:wrap.near',
    });
    expect(receivedBody).toEqual({
      to: '950c134ec86a21a8525d16d1dbae79258b923cabdaa8d32da284d931f74bdcb2',
      amount: '1000000',
      token: 'nep141:wrap.near',
    });
    expect(r.status).toBe('success');
  });

  it('strips idempotencyKey from the request body (keeps token)', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/transfer`, async ({ request }) => {
        receivedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          request_id: 'dddddddd-0000-0000-0000-000000000002',
          status: 'success',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.confidentialTransfer({
      to: 'bob-hex',
      amount: '1',
      token: 'nep141:wrap.near',
      idempotencyKey: 'transfer-key',
    });
    expect(receivedBody.idempotencyKey).toBeUndefined();
    expect(receivedBody.token).toBe('nep141:wrap.near');
  });

  it('throws WalletFrozenError on 403 wallet_frozen', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/transfer`, () => {
        return HttpResponse.json({ error: 'wallet_frozen' }, { status: 403 });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.confidentialTransfer({ to: 'bob-hex', amount: '1', token: 'nep141:wrap.near' }),
    ).rejects.toBeInstanceOf(WalletFrozenError);
  });
});

describe('Confidential Intents: confidentialSwap + confidentialSwapQuote', () => {
  it('confidentialSwap returns a ConfidentialOpResponse', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/swap`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          request_id: 'eeeeeeee-0000-0000-0000-000000000001',
          status: 'processing',
          intent_hash: 'cintent-swap',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialSwap({
      token_in: 'nep141:wrap.near',
      token_out: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
      amount_in: '5000000000000000000000000',
    });
    expect(receivedBody).toMatchObject({ token_in: 'nep141:wrap.near' });
    expect(r.status).toBe('processing');
    expect(r.intent_hash).toBe('cintent-swap');
  });

  it('confidentialSwap throws BadRequestError on 400 (e.g. token_in == token_out)', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/swap`, () => {
        return HttpResponse.json(
          { error: 'bad_request', message: 'token_in == token_out' },
          { status: 400 },
        );
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.confidentialSwap({
        token_in: 'nep141:wrap.near',
        token_out: 'nep141:wrap.near',
        amount_in: '1',
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('confidentialSwapQuote returns a quote and does NOT attach X-Idempotency-Key', async () => {
    let receivedKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/swap/quote`, ({ request }) => {
        receivedKey = request.headers.get('idempotency-key');
        return HttpResponse.json({
          amount_out: '950000',
          min_amount_out: '940000',
          time_estimate_seconds: 12,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialSwapQuote({
      token_in: 'nep141:wrap.near',
      token_out: 'nep141:usdt.tether-token.near',
      amount_in: '1000',
    });
    expect(r.amount_out).toBe('950000');
    expect(receivedKey).toBeNull();
  });
});

describe('Confidential Intents: confidentialDepositCrossChain', () => {
  it('forwards source_asset + amount and returns a deposit_address', async () => {
    let receivedBody: unknown = null;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/deposit/cross-chain`, async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({
          intent_id: 'cdi-1',
          deposit_address: '5AmGa2Bcfajbytg55UUb4vCAAzKBMYKZNQwx5S2BH2qf',
          amount: '500000',
          amount_out: '499490',
          min_amount_out: '494495',
          expires_at: '2026-06-02T00:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialDepositCrossChain({
      source_asset: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near',
      amount: '500000',
    });
    expect(receivedBody).toEqual({
      source_asset: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near',
      amount: '500000',
    });
    expect(r.deposit_address).toBe('5AmGa2Bcfajbytg55UUb4vCAAzKBMYKZNQwx5S2BH2qf');
    expect(r.intent_id).toBe('cdi-1');
  });

  it('surfaces the optional hint field when present (NEAR-source path)', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/deposit/cross-chain`, () => {
        return HttpResponse.json({
          intent_id: 'cdi-2',
          deposit_address: 'f51768dc0c4d4bbb78890262da9882dee2ee5b6c2fcf2c527e56c6eadcb54353',
          amount: '500000',
          amount_out: '500000',
          min_amount_out: '500000',
          hint: 'source chain is near; POST /wallet/v1/intents/deposit is more direct',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialDepositCrossChain({
      chain: 'near',
      token: 'nep141:wrap.near',
      amount: '500000',
    });
    expect(r.hint).toContain('near');
  });

  // Deprecated alias delegates to the canonical /confidential/deposit/cross-chain path.
  it('confidentialDepositIntent (deprecated alias) delegates to the canonical path', async () => {
    let hit = false;
    server.use(
      http.post(`${BASE}/wallet/v1/confidential/deposit/cross-chain`, () => {
        hit = true;
        return HttpResponse.json({
          intent_id: 'cdi-3',
          deposit_address: '5AmGa2Bcfajbytg55UUb4vCAAzKBMYKZNQwx5S2BH2qf',
          amount: '500000',
          amount_out: '499490',
          min_amount_out: '494495',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialDepositIntent({
      source_asset: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near',
      amount: '500000',
    });
    expect(hit).toBe(true);
    expect(r.intent_id).toBe('cdi-3');
  });
});

describe('Confidential Intents: confidentialBalance', () => {
  it('forwards the token query param and returns a single balance', async () => {
    let receivedToken: string | null = null;
    server.use(
      http.get(`${BASE}/wallet/v1/confidential/balance`, ({ request }) => {
        receivedToken = new URL(request.url).searchParams.get('token');
        return HttpResponse.json({
          balance: '1000000',
          token: 'nep141:wrap.near',
          account_id: '950c134ec86a21a8525d16d1dbae79258b923cabdaa8d32da284d931f74bdcb2',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialBalance({ token: 'nep141:wrap.near' });
    expect(receivedToken).toBe('nep141:wrap.near');
    expect('balances' in r).toBe(false);
    if (!('balances' in r)) {
      expect(r.balance).toBe('1000000');
      expect(r.token).toBe('nep141:wrap.near');
    }
  });

  it('returns the full balances list when no token is given', async () => {
    let receivedQuery = '';
    server.use(
      http.get(`${BASE}/wallet/v1/confidential/balance`, ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json({
          balances: [
            { token: 'nep141:wrap.near', balance: '1000000' },
            { token: 'nep141:usdt.tether-token.near', balance: '250000' },
          ],
          account_id: '950c134ec86a21a8525d16d1dbae79258b923cabdaa8d32da284d931f74bdcb2',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.confidentialBalance();
    expect(receivedQuery).not.toContain('token=');
    expect('balances' in r).toBe(true);
    if ('balances' in r) {
      expect(r.balances).toHaveLength(2);
      expect(r.balances[0]?.token).toBe('nep141:wrap.near');
    }
  });
});

describe('Agent Connect binding', () => {
  it('records a personal_account binding and returns the executor to authorize', async () => {
    // The whole point of the response: the caller cannot add the executor to
    // its account's extension set until this call tells it which account that
    // is. So a PUT that omitted it would leave the flow with no next step.
    server.use(
      http.put(`${BASE}/wallet/v1/binding`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        expect(body.asset_account_id).toBe('user.testnet');
        expect(body.kind).toBe('personal_account');
        expect(body).not.toHaveProperty('impl_version');
        return HttpResponse.json({
          binding_id: 'bnd_1',
          wallet_id: 'w1',
          kind: 'personal_account',
          asset_account_id: 'user.testnet',
          owner_account_id: 'user.testnet',
          executor_account_id: 'ab'.repeat(32),
          binding_status: 'pending',
          created_at: '2026-08-19T00:00:00Z',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.putBinding({
      asset_account_id: 'user.testnet',
      kind: 'personal_account',
    });
    expect(r.executor_account_id).toBe('ab'.repeat(32));
    // Nothing is authorized yet — the executor is not in the set.
    expect(r.binding_status).toBe('pending');
  });

  it('asks for the setup kit as personal_account without the caller naming the mode', async () => {
    // There is no kit for the leased mode, so the SDK pins the only value the
    // endpoint accepts rather than letting a caller send one that 400s.
    server.use(
      http.get(`${BASE}/wallet/v1/binding/setup`, ({ request }) => {
        expect(new URL(request.url).searchParams.get('kind')).toBe('personal_account');
        return HttpResponse.json({
          kind: 'personal_account',
          asset_account_id: 'user.testnet',
          executor_account_id: 'ab'.repeat(32),
          code_hash: 'BwjDnyemmBhrCyuviDGpoQAm9mdjTfrX7ZjqgZB4MHvM',
          transactions: [{ signer_id: 'user.testnet', receiver_id: 'user.testnet', actions: [] }],
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.getBindingSetup();
    expect(r.transactions).toHaveLength(1);
    expect(r.transactions[0].signer_id).toBe('user.testnet');
  });

  it('deletes idempotently', async () => {
    server.use(
      http.delete(`${BASE}/wallet/v1/binding`, () =>
        HttpResponse.json({ binding_status: 'revoked', cancelled_approvals: 0 }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.deleteBinding();
    expect(r.binding_status).toBe('revoked');
  });
});

describe('Agent Connect refusals carry what a client acts on', () => {
  it('surfaces terminal, class and promise index instead of a bare message', async () => {
    // The whole reason `terminal` exists: an agent must not retry a spent
    // grant. A generic error with only {code, message} would force every
    // caller to parse a sentence — or, more likely, retry forever.
    server.use(
      http.post(`${BASE}/wallet/v1/call`, () =>
        HttpResponse.json(
          {
            error: 'agent_connect_denied',
            message: 'spend exceeds the granted cap',
            class: 'grant_exhausted',
            terminal: true,
            promise_index: 2,
            additional_violations: 1,
          },
          { status: 403 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.call({ receiver_id: 'agent.tla', method_name: 'w_execute_extension' }),
    ).rejects.toSatisfy((e: unknown) => {
      const err = e as AgentConnectDeniedError;
      expect(err).toBeInstanceOf(AgentConnectDeniedError);
      expect(err.terminal).toBe(true);
      expect(err.class).toBe('grant_exhausted');
      expect(err.promiseIndex).toBe(2);
      expect(err.additionalViolations).toBe(1);
      return true;
    });
  });

  it('defaults terminal to true when the field is absent', async () => {
    // A refusal we cannot classify is not one to retry blindly.
    server.use(
      http.post(`${BASE}/wallet/v1/call`, () =>
        HttpResponse.json({ error: 'agent_connect_denied', message: 'refused' }, { status: 403 }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.call({ receiver_id: 'agent.tla', method_name: 'w_execute_extension' }),
    ).rejects.toSatisfy((e: unknown) => {
      expect((e as AgentConnectDeniedError).terminal).toBe(true);
      return true;
    });
  });

  it('hands back the operation to poll when the wallet is busy', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/transfer`, () =>
        HttpResponse.json(
          {
            error: 'wallet_busy',
            message: 'another operation is using this wallet',
            in_flight_request_id: '11111111-2222-3333-4444-555555555555',
            in_flight_operation: 'swap',
          },
          { status: 409 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.transfer({ to: 'bob.near', amount: '1' })).rejects.toSatisfy(
      (e: unknown) => {
        const err = e as WalletBusyError;
        expect(err).toBeInstanceOf(WalletBusyError);
        expect(err.inFlightRequestId).toBe('11111111-2222-3333-4444-555555555555');
        expect(err.inFlightOperation).toBe('swap');
        return true;
      },
    );
  });

  it('names the operation even when there is no id to poll', async () => {
    // The case the field exists for. The coordinator withholds the id until the
    // request row is written — one handed out earlier answers 404, which reads
    // as a request that was lost — so a busy answer arriving in that first
    // moment has an operation and no id. A client that only reads the id sees
    // nothing at all and cannot tell a two-second transfer from a cross-chain
    // withdraw running for minutes.
    server.use(
      http.post(`${BASE}/wallet/v1/transfer`, () =>
        HttpResponse.json(
          {
            error: 'wallet_busy',
            message:
              'a cross_chain_withdraw is using this wallet and has not written its request yet',
            in_flight_request_id: null,
            in_flight_operation: 'cross_chain_withdraw',
          },
          { status: 409 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey, maxRetries: 0 });
    await expect(client.transfer({ to: 'bob.near', amount: '1' })).rejects.toSatisfy(
      (e: unknown) => {
        const err = e as WalletBusyError;
        expect(err).toBeInstanceOf(WalletBusyError);
        expect(err.inFlightRequestId).toBeNull();
        expect(err.inFlightOperation).toBe('cross_chain_withdraw');
        return true;
      },
    );
  });
});

describe('wallet_busy is the one 409 worth asking again', () => {
  it('retries a busy wallet and succeeds when it frees up', async () => {
    // The whole point of the carve-out. A wallet runs one money-moving
    // operation at a time so its limits are counted correctly, and a client
    // doing nothing special should not be handed a failure for a condition
    // that ends by itself a moment later.
    let attempts = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/transfer`, () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json(
            {
              error: 'wallet_busy',
              message: 'another operation is using this wallet',
              in_flight_request_id: 'req-42',
            },
            { status: 409 },
          );
        }
        return HttpResponse.json({ request_id: 'req-99', status: 'processing' });
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 },
    });
    const res = await client.transfer({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(attempts).toBe(2);
    expect(res.request_id).toBe('req-99');
  });

  it('gives up with a WalletBusyError that names what to poll', async () => {
    // Retrying is not the only option, and when it runs out the caller still
    // gets the operation id rather than a bare conflict.
    server.use(
      http.post(`${BASE}/wallet/v1/transfer`, () =>
        HttpResponse.json(
          {
            error: 'wallet_busy',
            message: 'another operation is using this wallet',
            in_flight_request_id: 'req-42',
          },
          { status: 409 },
        ),
      ),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 2 },
    });
    await expect(client.transfer({ chain: 'near', to: 'bob.near', amount: '1' })).rejects.toSatisfy(
      (e: unknown) => {
        const err = e as WalletBusyError;
        expect(err).toBeInstanceOf(WalletBusyError);
        expect(err.inFlightRequestId).toBe('req-42');
        return true;
      },
    );
  });

  it('a 200 duplicate_idempotency_key is thrown with the request it names, not returned as the answer', async () => {
    let attempts = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, () => {
        attempts += 1;
        return HttpResponse.json(
          {
            error: 'duplicate_idempotency_key',
            message: 'Request already processed: req-first',
            request_id: 'req-first',
            type: 'withdraw',
            status: 'processing',
            poll_url: '/wallet/v1/requests/req-first',
            created_at: '2026-10-03T10:00:00Z',
            checks: [{ check_id: 'c-1', check_key: 'k-1', status: 'creating' }],
          },
          { status: 200 },
        );
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 },
    });
    await expect(
      client.withdraw({ chain: 'near', to: 'bob.near', amount: '1', idempotencyKey: 'k-1' }),
    ).rejects.toSatisfy((e: unknown) => {
      const err = e as DuplicateRequestError;
      expect(err).toBeInstanceOf(DuplicateRequestError);
      expect(err.code).toBe('duplicate_idempotency_key');
      expect(err.status).toBe(200);
      expect(err.requestId).toBe('req-first');
      expect(err.requestType).toBe('withdraw');
      expect(err.requestStatus).toBe('processing');
      expect(err.pollUrl).toBe('/wallet/v1/requests/req-first');
      expect(err.checks).toEqual([{ check_id: 'c-1', check_key: 'k-1', status: 'creating' }]);
      return true;
    });
    expect(attempts).toBe(1);
  });

  it('sends X-Answer-Within when asked, and nothing when not', async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.post(`${BASE}/wallet/v1/intents/withdraw`, ({ request }) => {
        seen.push(request.headers.get('X-Answer-Within'));
        return HttpResponse.json({
          request_id: 'r',
          status: 'processing',
          poll_url: '/wallet/v1/requests/r',
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1', answerWithinSeconds: 5 });
    await client.withdraw({ chain: 'near', to: 'bob.near', amount: '1' });
    expect(seen).toEqual(['5', null]);
  });

  it('does NOT retry a 409 that will never resolve itself', async () => {
    // Judged by code, not by status. A duplicate idempotency key is the same
    // 409 and repeating it is pointless — worse, it teaches a client that
    // conflicts are transient.
    let attempts = 0;
    server.use(
      http.post(`${BASE}/wallet/v1/transfer`, () => {
        attempts += 1;
        return HttpResponse.json(
          { error: 'duplicate_idempotency_key', message: 'already submitted' },
          { status: 409 },
        );
      }),
    );
    const client = new OutlayerClient({
      apiKey,
      retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 },
    });
    await expect(client.transfer({ chain: 'near', to: 'bob.near', amount: '1' })).rejects.toThrow();
    expect(attempts).toBe(1);
  });
});

// ============================================================================
// Limit orders
// ============================================================================

describe('Limit orders', () => {
  // A 1Click order as this API reports it: snake_case names, lower-case values.
  const order = {
    order_id: 'order_7A9J0b3TP4yjYvGDL3xy9',
    deposit_address: '5a56efb1258406710198281a65b0dd01025b36bb30c777c9178e3e26c36027a7',
    fill_status: 'open',
    payout_status: 'not_started',
    is_payout_status_final: false,
    base_asset: 'nep141:wrap.near',
    quote_asset: 'nep141:usdc.near',
    side: 'sell',
    quantity: '100000000000000000000000',
    price: '12',
    deposited_amount: '100000000000000000000000',
    swap_view: {
      origin_asset: 'nep141:wrap.near',
      destination_asset: 'nep141:usdc.near',
      swap_type: 'exact_input',
      amount_in: '100000000000000000000000',
      min_amount_out: '1200000',
    },
    app_fees: [{ recipient: 'fee.near', fee: 20 }],
    recipient: 'wallet.near',
    recipient_type: 'intents',
    refund_to: 'wallet.near',
    refund_type: 'intents',
  };

  it('sends the order as the body and the idempotency key as a header, never both in one', async () => {
    let seenBody: unknown;
    let seenKey: string | null = null;
    server.use(
      http.post(`${BASE}/wallet/v1/limit-orders`, async ({ request }) => {
        seenBody = await request.json();
        seenKey =
          request.headers.get('x-idempotency-key') ?? request.headers.get('idempotency-key');
        return HttpResponse.json({ request_id: 'r1', ...order, transfer_intent_hash: 'h' });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const res = await client.createLimitOrder({
      base_asset: 'nep141:wrap.near',
      quote_asset: 'nep141:usdc.near',
      side: 'sell',
      quantity: '100000000000000000000000',
      price: '12',
      recipient: '0x1111111111111111111111111111111111111111',
      recipient_type: 'destination_chain',
      idempotencyKey: 'once',
    });
    expect(res).toMatchObject({ order_id: order.order_id, request_id: 'r1' });
    expect(seenKey).toBe('once');
    expect(seenBody).not.toHaveProperty('idempotencyKey');
    // 1Click's own parameter names go through as they are.
    expect(seenBody).toMatchObject({
      side: 'sell',
      price: '12',
      recipient_type: 'destination_chain',
    });
  });

  it('hands back the pending approval of a multisig wallet as it is, told apart by order_id', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/limit-orders`, () =>
        HttpResponse.json({
          request_id: '11111111-1111-1111-1111-111111111111',
          status: 'pending_approval',
          approval_id: '22222222-2222-2222-2222-222222222222',
          required: 2,
          approved: 0,
          request_hash: 'abc',
        }),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    const res = await client.createLimitOrder({
      base_asset: 'a',
      quote_asset: 'b',
      side: 'buy',
      quantity: '1',
      price: '0.5',
    });
    expect('order_id' in res).toBe(false);
    expect(res).toHaveProperty('approval_id');
  });

  it('reads, lists and cancels by the paths the API serves', async () => {
    const hit: string[] = [];
    server.use(
      http.get(`${BASE}/wallet/v1/limit-orders/:id`, ({ params }) => {
        hit.push(`get:${params.id}`);
        return HttpResponse.json(order);
      }),
      http.get(`${BASE}/wallet/v1/limit-orders`, ({ request }) => {
        const sp = new URL(request.url).searchParams;
        hit.push(
          sp.has('limit')
            ? `list:${sp.get('limit')}/${sp.get('offset')}`
            : `list:${sp.get('open')}`,
        );
        return HttpResponse.json([order]);
      }),
      http.post(`${BASE}/wallet/v1/limit-orders/:id/cancel`, ({ params }) => {
        hit.push(`cancel:${params.id}`);
        return HttpResponse.json({ ...order, fill_status: 'pending_cancel' });
      }),
      http.post(`${BASE}/wallet/v1/limit-orders/cancel-all`, ({ request }) => {
        const offset = new URL(request.url).searchParams.get('offset');
        hit.push(offset === null ? 'cancel-all' : `cancel-all:${offset}`);
        return HttpResponse.json({
          known: 1,
          cancelled: 1,
          failed: 0,
          remaining: 0,
          complete: true,
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    await client.getLimitOrder('order_x');
    await client.listLimitOrders({ open: true });
    await client.listLimitOrders();
    await client.listLimitOrders({ limit: 100, offset: 200 });
    const cancelled = await client.cancelLimitOrder('order_x');
    const all = await client.cancelAllLimitOrders();
    await client.cancelAllLimitOrders({ offset: 50 });

    expect(hit).toEqual([
      'get:order_x',
      'list:true',
      'list:null',
      'list:100/200',
      'cancel:order_x',
      'cancel-all',
      'cancel-all:50',
    ]);
    // Accepted for cancellation is not finished: a last slice may still fill,
    // and the only terminal signal is the payout flag.
    expect(cancelled.fill_status).toBe('pending_cancel');
    expect(cancelled.is_payout_status_final).toBe(false);
    expect(all.complete).toBe(true);
  });

  it('turns a policy refusal into the error a caller already handles', async () => {
    server.use(
      http.post(`${BASE}/wallet/v1/limit-orders`, () =>
        HttpResponse.json(
          {
            error: 'policy_denied',
            message: "Capability for 'limit_order' is not enabled by policy",
          },
          { status: 403 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(
      client.createLimitOrder({
        base_asset: 'a',
        quote_asset: 'b',
        side: 'sell',
        quantity: '1',
        price: '1',
      }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
  });
});

describe('On-chain custody: the wallet contract of a wallet', () => {
  const tee = 'cd'.repeat(32);
  // the shapes the API carries: a public key in base64, a key hash in hex
  const agent = btoa(String.fromCharCode(...new Uint8Array(1952).fill(0xab)));
  const agentHash = 'ef'.repeat(32);
  const contract = {
    account_id: 'trader.alice.near',
    agent_public_key: agent,
    agent_key_hash: agentHash,
  };

  it('reads the enclave key the wallet contract is initialised with', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/contract/key`, ({ request }) => {
        expect(request.headers.get('authorization')).toBe(`Bearer ${apiKey}`);
        return HttpResponse.json({
          tee_key_hash: tee,
          standard: 'wallet-two-key-ml-dsa-65',
          root: 'ckd-bls12-381:0',
          scope: 'owner:alice.near:1',
          keystore_public_key: 'ed25519:FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z',
          tee_key_signature: '5e'.repeat(64),
        });
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.getWalletContractKey();
    expect(r.tee_key_hash).toBe(tee);
    expect(r.standard).toBe('wallet-two-key-ml-dsa-65');
    expect(r.root).toBe('ckd-bls12-381:0');
  });

  it("names the account with the agent's key and returns what the chain holds for it", async () => {
    server.use(
      http.put(`${BASE}/wallet/v1/contract`, async ({ request }) => {
        // The body is the account and the agent's key, and nothing else: the
        // route refuses a field it does not name.
        expect(await request.json()).toEqual({
          account_id: 'trader.alice.near',
          agent_public_key: agent,
        });
        return HttpResponse.json(contract);
      }),
    );
    const client = new OutlayerClient({ apiKey });
    const r = await client.putWalletContract('trader.alice.near', agent);
    expect(r.account_id).toBe('trader.alice.near');
    expect(r.agent_public_key).toBe(agent);
    expect(r.agent_key_hash).toBe(agentHash);
  });

  it('refuses an account set up for another wallet as a bad request', async () => {
    server.use(
      http.put(`${BASE}/wallet/v1/contract`, () =>
        HttpResponse.json(
          {
            error: 'bad_request',
            message:
              "The wallet contract on `other.near` was not set up for this wallet: its TEE key is not this wallet's.",
          },
          { status: 400 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.putWalletContract('other.near', agent)).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it('reads the wallet contract', async () => {
    server.use(http.get(`${BASE}/wallet/v1/contract`, () => HttpResponse.json(contract)));
    const client = new OutlayerClient({ apiKey });
    const r = await client.getWalletContract();
    expect(r).toEqual(contract);
  });

  it('answers a wallet with no wallet contract as not found', async () => {
    server.use(
      http.get(`${BASE}/wallet/v1/contract`, () =>
        HttpResponse.json(
          { error: 'request_not_found', message: 'Request not found' },
          { status: 404 },
        ),
      ),
    );
    const client = new OutlayerClient({ apiKey });
    await expect(client.getWalletContract()).rejects.toBeInstanceOf(NotFoundError);
  });
});
