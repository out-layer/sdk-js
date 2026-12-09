import { errorFromResponse } from './errors.js';
import {
  type ClientOptions,
  DEFAULT_RETRY,
  type FetchClient,
  type RetryConfig,
  type UnauthenticatedOptions,
  makeClient,
  makeUnauthenticatedClient,
  newIdempotencyKey,
  runWithRetry,
} from './http.js';
import type { components } from './types.js';

type Schemas = components['schemas'];

// ---------------------------------------------------------------------------
// Re-exported user-facing types (so consumers don't import paths/components)
// ---------------------------------------------------------------------------

export type Chain = Schemas['Chain'];
export type RequestType = Schemas['RequestType'];
export type RequestStatus = Schemas['RequestStatus'];

export type RegisterRequest = Schemas['RegisterRequest'];
export type RegisterResponse = Schemas['RegisterResponse'];
export type AddressResponse = Schemas['AddressResponse'];
export type BalanceResponse = Schemas['BalanceResponse'];
export type TokensResponse = Schemas['TokensResponse'];
/** The enclave's key of a wallet's wallet contract (`GET /wallet/v1/contract/key`). */
export type WalletContractKeyResponse = Schemas['WalletContractKeyResponse'];
/** The account that is a wallet's wallet contract, the agent's key and its hash read from the chain. */
export type WalletContractResponse = Schemas['WalletContractResponse'];
export type PutBindingRequest = Schemas['PutBindingRequest'];
export type BindingResponse = Schemas['BindingResponse'];
export type DeleteBindingResponse = Schemas['DeleteBindingResponse'];
export type BindingSetupResponse = Schemas['BindingSetupResponse'];
/** The structured `403` the Agent Connect pre-flight answers with. */
export type AgentConnectDeniedResponse = Schemas['AgentConnectDeniedResponse'];

export type CallRequest = Schemas['CallRequest'];
export type CallResponse = Schemas['CallResponse'];
export type TransferRequest = Schemas['TransferRequest'];
export type DeleteRequest = Schemas['DeleteRequest'];
export type DeleteResponse = Schemas['DeleteResponse'];
export type StorageDepositRequest = Schemas['StorageDepositRequest'];
export type StorageDepositResponse = Schemas['StorageDepositResponse'];
export type IntentsDepositRequest = Schemas['IntentsDepositRequest'];
export type IntentsDepositResponse = Schemas['IntentsDepositResponse'];

export type WithdrawRequest = Schemas['WithdrawRequest'];
export type WithdrawResponse = Schemas['WithdrawResponse'];
export type IntentsTransferRequest = Schemas['IntentsTransferRequest'];
export type IntentsStorageDepositRequest = Schemas['IntentsStorageDepositRequest'];
export type IntentsStorageDepositResponse = Schemas['IntentsStorageDepositResponse'];
export type DryRunResponse = Schemas['DryRunResponse'];
/** A 1Click quote's figures, as dry-runs, quotes and request results carry them. */
export type QuoteFigures = Schemas['QuoteFigures'];
/** The quote a request ran with: `result.quote` of a cross-chain withdraw or a swap. */
export type ExecutedQuote = Schemas['ExecutedQuote'];

export type SwapRequest = Schemas['SwapRequest'];
export type SwapResponse = Schemas['SwapResponse'];
export type SwapQuoteResponse = Schemas['SwapQuoteResponse'];

export type EvmSignTypedDataRequest = Schemas['EvmSignTypedDataRequest'];
export type EvmSignMessageRequest = Schemas['EvmSignMessageRequest'];
export type EvmSignTransactionRequest = Schemas['EvmSignTransactionRequest'];
export type EvmSignResponse = Schemas['EvmSignResponse'];

export type SignMessageRequest = Schemas['SignMessageRequest'];
export type SignMessageResponse = Schemas['SignMessageResponse'];

export type AuthSignRequest = Schemas['AuthSignRequest'];
export type ExitLinkResponse = Schemas['ExitLinkResponse'];
export type ExitOwnerOfWallet = Schemas['ExitOwnerOfWallet'];
export type AuthSignResponse = Schemas['AuthSignResponse'];

export type DepositIntentRequest = Schemas['DepositIntentRequest'];
export type DepositIntentResponse = Schemas['DepositIntentResponse'];
export type DepositStatusResponse = Schemas['DepositStatusResponse'];

export type LimitOrderCreateRequest = Schemas['LimitOrderCreateRequest'];
export type LimitOrder = Schemas['LimitOrder'];
export type LimitOrderCreated = Schemas['LimitOrderCreated'];
export type LimitOrderPendingApproval = Schemas['LimitOrderPendingApproval'];
export type LimitOrderProcessing = Schemas['LimitOrderProcessing'];
export type LimitOrderCancelAllResponse = Schemas['LimitOrderCancelAllResponse'];
export type PaymentCheckCreateRequest = Schemas['PaymentCheckCreateRequest'];
export type PaymentCheckCreateResponse = Schemas['PaymentCheckCreateResponse'];
export type PaymentCheckBatchCreateRequest = Schemas['PaymentCheckBatchCreateRequest'];
export type PaymentCheckBatchCreateResponse = Schemas['PaymentCheckBatchCreateResponse'];
export type PaymentCheckClaimRequest = Schemas['PaymentCheckClaimRequest'];
export type PaymentCheckClaimResponse = Schemas['PaymentCheckClaimResponse'];
export type PaymentCheckReclaimRequest = Schemas['PaymentCheckReclaimRequest'];
export type PaymentCheckReclaimResponse = Schemas['PaymentCheckReclaimResponse'];
export type PaymentCheckStatusResponse = Schemas['PaymentCheckStatusResponse'];
export type PaymentCheckListResponse = Schemas['PaymentCheckListResponse'];
export type PaymentCheckPeekRequest = Schemas['PaymentCheckPeekRequest'];
export type PaymentCheckPeekResponse = Schemas['PaymentCheckPeekResponse'];

export type TrialKeyResponse = Schemas['TrialKeyResponse'];
export type PaymentKeyResponse = Schemas['PaymentKeyResponse'];
export type SponsorshipResponse = Schemas['SponsorshipResponse'];

export type RequestStatusResponse = Schemas['RequestStatusResponse'];
export type RequestListResponse = Schemas['RequestListResponse'];

export type PolicyResponse = Schemas['PolicyResponse'];
export type PolicyOf = Schemas['PolicyOf'];
export type PolicyRules = Schemas['PolicyRules'];
export type ApprovalConfig = Schemas['ApprovalConfig'];
export type Capabilities = Schemas['Capabilities'];
export type EncryptPolicyRequest = Schemas['EncryptPolicyRequest'];
export type EncryptPolicyResponse = Schemas['EncryptPolicyResponse'];
export type OpenPolicyResponse = Schemas['OpenPolicyResponse'];
export type SignPolicyResponse = Schemas['SignPolicyResponse'];
export type SignedPolicy = Schemas['SignedPolicy'];
export type PolicyUpdatePending = Schemas['PolicyUpdatePending'];

export type PendingApproval = Schemas['PendingApproval'];
export type PendingApprovalsResponse = Schemas['PendingApprovalsResponse'];
export type ApprovalDetail = Schemas['ApprovalDetail'];
export type Nep413Auth = Schemas['Nep413Auth'];
export type ApproveResponse = Schemas['ApproveResponse'];
export type RejectResponse = Schemas['RejectResponse'];

export type AuditEvent = Schemas['AuditEvent'];
export type AuditResponse = Schemas['AuditResponse'];

// === Confidential Intents ===
// Request bodies are structural aliases of their public /intents/* siblings
// (allOf in the spec); the alias just adds documentation. Read-only quotes
// reuse SwapQuoteResponse; async actions return ConfidentialOpResponse.
export type ConfidentialShieldRequest = Schemas['ConfidentialShieldRequest'];
export type ConfidentialUnshieldRequest = Schemas['ConfidentialUnshieldRequest'];
export type ConfidentialWithdrawRequest = Schemas['ConfidentialWithdrawRequest'];
export type ConfidentialTransferRequest = Schemas['ConfidentialTransferRequest'];
export type ConfidentialSwapRequest = Schemas['ConfidentialSwapRequest'];
export type ConfidentialDepositIntentRequest = Schemas['ConfidentialDepositIntentRequest'];
export type ConfidentialDepositIntentResponse = Schemas['ConfidentialDepositIntentResponse'];
export type ConfidentialOpResponse = Schemas['ConfidentialOpResponse'];
export type ConfidentialBalanceResponse = Schemas['ConfidentialBalanceResponse'];
export type ConfidentialBalancesResponse = Schemas['ConfidentialBalancesResponse'];

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

type Idempotent = {
  idempotencyKey?: string;
  /**
   * How many seconds the call waits for the operation to settle before it
   * answers `status: "processing"` with a `poll_url` (0–80; the server's full
   * wait when absent). Set it below your own timeout.
   */
  answerWithinSeconds?: number;
};

/**
 * Called ONCE per operation, outside the closure `runWithRetry` re-runs: a key
 * minted inside it would be a new key on every attempt, and a retry of a write
 * that did execute would execute again.
 */
function idempotencyHeader(
  key: string | undefined,
  answerWithinSeconds?: number,
): Record<string, string> {
  const headers: Record<string, string> = { 'X-Idempotency-Key': key ?? newIdempotencyKey() };
  if (answerWithinSeconds !== undefined) headers['X-Answer-Within'] = String(answerWithinSeconds);
  return headers;
}

// ---------------------------------------------------------------------------
// Sub-namespaces
// ---------------------------------------------------------------------------

export class PolicyAPI {
  constructor(
    private readonly client: FetchClient,
    private readonly retry: Required<RetryConfig>,
  ) {}

  /**
   * One of the wallet's policies: `agent` (the default), or `wallet_contract`
   * for a wallet that has a wallet contract — each is its own entry on chain,
   * under its own key (`wallet_pubkey`), with its own usage.
   */
  get(policyOf: PolicyOf = 'agent'): Promise<PolicyResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/policy', { params: { query: { of: policyOf } } }),
      this.retry,
    );
  }

  /**
   * Encrypt a policy for `store_wallet_policy`.
   *
   * The caller cannot decrypt `encrypted_base64`, so the answer carries what
   * holds it to a plaintext: `policy_json` and the keystore's statement over
   * the two. Before the ciphertext is signed into a transaction, pass the
   * answer to `verifyPolicyStatement` with your own wallet key, DAO and RPC,
   * and read the text it returns to see that it is the policy you asked for.
   * The API passes the statement through and checks none of it. Its
   * `wallet_pubkey` is the key of the policy named by `policy_of`.
   */
  encrypt(body: EncryptPolicyRequest): Promise<EncryptPolicyResponse> {
    return runWithRetry(() => this.client.POST('/wallet/v1/encrypt-policy', { body }), this.retry);
  }

  /**
   * The plaintext of a policy's ciphertext, with the keystore's statement
   * over the two. To read a stored policy without trusting the API, take
   * `encryptedData` from your own `get_wallet_policy` view call on the
   * contract and pass the answer to `verifyPolicyStatement`.
   */
  open(encryptedData: string, policyOf: PolicyOf = 'agent'): Promise<OpenPolicyResponse> {
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/open-policy', {
          body: { encrypted_data: encryptedData, policy_of: policyOf },
        }),
      this.retry,
    );
  }

  /**
   * Sign an encrypted policy for on-chain submission.
   *
   * `caller` is the NEAR account that will SEND `store_wallet_policy`, and it
   * is part of what gets signed — the answer works for that account and no
   * other. Sending the result from anywhere else is refused on chain, which is
   * what stops a signature read off the chain being filed again by a stranger.
   *
   * `unfreeze` asks the write to lift the contract's freeze too. While the
   * policy is locked it is the way a frozen wallet is unfrozen: the
   * approvers vote on it with the rest of the change, and the lock stays.
   *
   * The answer is either a `SignedPolicy` — pass its `version`, `locked`,
   * `unfreeze` and `valid_until` to `store_wallet_policy` exactly as
   * answered, all four are inside the signature — or, when the policy on
   * chain is locked (`approval.locked`), a `PolicyUpdatePending`
   * (`status: 'pending_approval'`): the current policy's approvers vote on
   * `approval_id`, and once the threshold is met the signature is on
   * `requests.get(request_id)` (`result`), with the same four fields.
   *
   * `policyOf` names the policy the ciphertext is of (`agent` by default):
   * a ciphertext of one does not sign as the other.
   */
  async sign(
    encryptedData: string,
    caller: string,
    options: { unfreeze?: boolean; policyOf?: PolicyOf } = {},
  ): Promise<SignPolicyResponse> {
    const unfreeze = options.unfreeze ?? false;
    const policyOf = options.policyOf ?? 'agent';
    const answer = await runWithRetry(
      () =>
        this.client.POST('/wallet/v1/sign-policy', {
          body: { encrypted_data: encryptedData, caller, unfreeze, policy_of: policyOf },
        }),
      this.retry,
    );
    // The answer's unfreeze is signed and goes to the contract as answered: one
    // other than asked would lift, or keep, a freeze nobody asked about.
    // A held write says so in `status` and carries no signature; a signed one has no `status`.
    const shape = answer as {
      status?: unknown;
      signature_hex?: unknown;
      unfreeze?: unknown;
      request_data?: unknown;
    };
    const held = shape.status === 'pending_approval';
    if (held ? shape.signature_hex !== undefined : shape.status !== undefined) {
      throw new Error(
        'sign-policy answered neither a signed write nor one held for approval: do not store this write',
      );
    }
    const answered = held
      ? (shape.request_data as { unfreeze?: unknown } | undefined)?.unfreeze
      : shape.unfreeze;
    if (answered !== unfreeze) {
      throw new Error(
        `sign-policy answered unfreeze ${String(answered)}, but ${String(unfreeze)} was asked: do not store this write`,
      );
    }
    // A signature over the other policy's key would store this text there.
    const of = (answer as { policy_of?: unknown }).policy_of;
    if (of !== policyOf) {
      throw new Error(`sign-policy answered the ${String(of)} policy, but ${policyOf} was asked: do not store this write`);
    }
    return answer;
  }

  invalidateCache(walletId: string): Promise<void> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/invalidate-cache', { body: { wallet_id: walletId } }),
      this.retry,
    ).then(() => undefined);
  }
}

export class ApprovalsAPI {
  constructor(
    private readonly client: FetchClient,
    private readonly retry: Required<RetryConfig>,
  ) {}

  listPending(): Promise<PendingApprovalsResponse> {
    return runWithRetry(() => this.client.GET('/wallet/v1/pending_approvals'), this.retry);
  }

  /**
   * Fetch one pending approval's detail (public, read-only). Returns the
   * `wallet_pubkey`, `request_hash` and `valid_until` an approver must bind into
   * the NEP-413 vote message (`approve:{id}:{wallet_pubkey}:{request_hash}:{valid_until}`), and the
   * canonical `op` to render. Use before {@link approve} to build the signature.
   */
  detail(approvalId: string): Promise<ApprovalDetail> {
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/approval/{id}', {
          params: { path: { id: approvalId } },
        }),
      this.retry,
    );
  }

  approve(approvalId: string, auth: Nep413Auth): Promise<ApproveResponse> {
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/approve/{id}', {
          params: { path: { id: approvalId } },
          body: auth,
        }),
      this.retry,
    );
  }

  reject(approvalId: string, auth: Nep413Auth, reason?: string): Promise<RejectResponse> {
    const body = reason !== undefined ? { ...auth, reason } : auth;
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/reject/{id}', {
          params: { path: { id: approvalId } },
          body,
        }),
      this.retry,
    );
  }
}

export class AuditAPI {
  constructor(
    private readonly client: FetchClient,
    private readonly retry: Required<RetryConfig>,
  ) {}

  list(opts: { limit?: number; offset?: number } = {}): Promise<AuditResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/audit', { params: { query: opts } }),
      this.retry,
    );
  }
}

// ---------------------------------------------------------------------------
// Main client
// ---------------------------------------------------------------------------

export class OutlayerClient {
  private readonly client: FetchClient;
  private readonly retry: Required<RetryConfig>;

  readonly policy: PolicyAPI;
  readonly approvals: ApprovalsAPI;
  readonly audit: AuditAPI;

  constructor(opts: ClientOptions) {
    const { client, retry } = makeClient(opts);
    this.client = client;
    this.retry = retry;
    this.policy = new PolicyAPI(client, retry);
    this.approvals = new ApprovalsAPI(client, retry);
    this.audit = new AuditAPI(client, retry);
  }

  // ------- Static factory: register a new wallet (no auth) -------

  /**
   * Register a new wallet and obtain an API key.
   *
   * - Empty call: anonymous wallet on OutLayer's shared master. Convenient, no setup.
   * - With `vaultId`: bind to a deployed customer vault so keys derive through
   *   the per-vault master. Vault binding is permanent.
   * - With `body`: full control — pass any `RegisterRequest` field (e.g., NEP-413
   *   account-binding fields). `vaultId` is merged into `body.vault_id` if not
   *   already set.
   *
   * Vault deployment is NOT done here — use the dashboard
   * (https://app.outlayer.ai/vault) or `outlayer vault init` CLI.
   * See docs/vaults.md for the full flow.
   */
  static async register(
    opts: {
      vaultId?: string;
      body?: RegisterRequest;
    } & UnauthenticatedOptions = {},
  ): Promise<RegisterResponse> {
    const client = makeUnauthenticatedClient(opts);
    const body: RegisterRequest = { ...(opts.body ?? {}) };
    if (opts.vaultId !== undefined && body.vault_id === undefined) {
      body.vault_id = opts.vaultId;
    }
    const { data, error, response } = await client.POST('/register', { body });
    if (!response.ok) throw await errorFromResponse(response, error);
    return data as RegisterResponse;
  }

  /**
   * Ask for a wallet whose owner can leave OutLayer with its keys.
   *
   * The owner is a NEAR account registered in the keystore DAO, and that
   * registration is a transaction a person signs, so an agent cannot create
   * such a wallet itself. Hand the user
   * `https://app.outlayer.ai/exit?link=<link>`, keep `api_key`, and poll
   * `getAddress` on a client made with it: 401 until the user has finished,
   * the address — with `exit_owner` — after.
   *
   * Without `seed` the wallet takes the owner's next free numbered seed.
   * Nothing is stored by this call; a link is used once and creates a new
   * wallet only.
   */
  static async createExitLink(
    opts: { seed?: string } & UnauthenticatedOptions = {},
  ): Promise<ExitLinkResponse> {
    const client = makeUnauthenticatedClient(opts);
    const body = opts.seed !== undefined ? { seed: opts.seed } : {};
    const { data, error, response } = await client.POST('/wallet/v1/exit-link', { body });
    if (!response.ok) throw await errorFromResponse(response, error);
    return data as ExitLinkResponse;
  }

  // ------- Wallet read -------

  /**
   * Derive the wallet's address on `chain`. `subPath` (EVM chains only) names a
   * sub-key of the wallet's EVM key — a distinct address one level below the
   * wallet's own, for balances that must not reach each other; the same path
   * given to `evmSign*` signs with that key.
   */
  getAddress(chain: Chain, subPath?: string): Promise<AddressResponse> {
    const query: { chain: Chain; sub_path?: string } = { chain };
    if (subPath) query.sub_path = subPath;
    return runWithRetry(
      () => this.client.GET('/wallet/v1/address', { params: { query } }),
      this.retry,
    );
  }

  getBalance(
    opts: { chain?: Chain; token?: string; source?: 'chain' | 'intents' } = {},
  ): Promise<BalanceResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/balance', { params: { query: opts } }),
      this.retry,
    );
  }

  listTokens(): Promise<TokensResponse> {
    return runWithRetry(() => this.client.GET('/wallet/v1/tokens'), this.retry);
  }

  // ------- On-chain custody: the wallet's wallet contract -------

  /**
   * The hash of the enclave's ML-DSA-65 public key of this wallet's wallet
   * contract, in hex: the second half of the pair of key hashes the wallet
   * contract's `w_init` takes (the first is the hash of the agent's own
   * public key, `AgentKey.keyHash`). For a wallet with an owner; any other
   * wallet is refused with `400`. The answer carries the keystore's signed
   * statement of the hash: hold it to `verifyTeeKey` before it is used.
   */
  getWalletContractKey(): Promise<WalletContractKeyResponse> {
    return runWithRetry(() => this.client.GET('/wallet/v1/contract/key'), this.retry);
  }

  /**
   * Name the account that is this wallet's wallet contract, with the agent's
   * public key (`AgentKey.publicKey`). The account's pair of key hashes is
   * read from the chain: its first half has to be the hash of that key, and
   * its second half the hash {@link getWalletContractKey} returns. An account
   * set up for another wallet or another agent key is refused with `400`.
   * Naming the account again reads its pair again; a wallet that has a
   * wallet contract is named with no other account (`409`), and moves only
   * by a setup its owner finishes.
   *
   * The operations of the wallet contract are run with `WalletContract`, each
   * request signed by the agent's key.
   */
  putWalletContract(accountId: string, agentPublicKey: string): Promise<WalletContractResponse> {
    return runWithRetry(
      () =>
        this.client.PUT('/wallet/v1/contract', {
          body: { account_id: accountId, agent_public_key: agentPublicKey },
        }),
      this.retry,
    );
  }

  /** This wallet's wallet contract. Throws `NotFoundError` when it has none. */
  getWalletContract(): Promise<WalletContractResponse> {
    return runWithRetry(() => this.client.GET('/wallet/v1/contract'), this.retry);
  }

  // ------- Agent Connect binding -------

  /**
   * Record which on-chain account this wallet operates, in one of two
   * mutually exclusive modes.
   *
   * - `hos_lease` (the default when `kind` is omitted) — a leased, keyless
   *   account. `impl_version` and `owner_account_id` are required.
   * - `personal_account` — your own named account, with the wallet contract
   *   you install yourself via {@link getBindingSetup}. `impl_version` is
   *   REJECTED here (that mode is versioned by the account's code hash) and
   *   `owner_account_id`, if given, must equal `asset_account_id`.
   *
   * The response carries `executor_account_id` — the identity to add to the
   * account's extension set. Until it is there, `binding_status` stays
   * `pending`: this call records a relationship and authorizes nothing.
   */
  putBinding(body: PutBindingRequest): Promise<BindingResponse> {
    return runWithRetry(() => this.client.PUT('/wallet/v1/binding', { body }), this.retry);
  }

  /**
   * The binding, refreshed against the chain. Throws `404` when the wallet has
   * none. `gas_balance_low` says the executor needs topping up before calls
   * start failing for gas.
   */
  getBinding(): Promise<BindingResponse> {
    return runWithRetry(() => this.client.GET('/wallet/v1/binding'), this.retry);
  }

  /**
   * End the binding. Idempotent — deleting when there is none is a success.
   * Pending approvals aimed at the bound account are cancelled rather than
   * left completable.
   */
  deleteBinding(): Promise<DeleteBindingResponse> {
    return runWithRetry(() => this.client.DELETE('/wallet/v1/binding'), this.retry);
  }

  /**
   * The balance of the account this wallet is BOUND to — where an Agent
   * Connect wallet's product money lives.
   *
   * {@link balance} is the wallet's own account (gas, and whatever it holds
   * itself). One rule for the whole API: everything under `binding` is the
   * bound account, everything else is the wallet.
   *
   * Throws `404` when there is no binding and `400` when it is still pending —
   * never the wallet's own figure under an asset label.
   */
  bindingBalance(query: { token?: string } = {}): Promise<BalanceResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/binding/balance', { params: { query } }),
      this.retry,
    );
  }

  /**
   * Spend from the BOUND account: native NEAR, or a NEP-141 token.
   *
   * A builder over the same lane {@link call} exposes — identical policy,
   * pre-flight, spend-grant rules and approval path — so you do not assemble
   * the nested base64 envelope yourself. `to` is the LOGICAL recipient, not
   * the token contract.
   *
   * Separate from {@link transfer}, which moves the wallet's OWN funds. The
   * two are different operations, not modes of one: this one can refuse with
   * `AgentConnectDeniedError` — read `terminal` before retrying.
   */
  bindingTransfer(body: {
    to: string;
    amount: string;
    token?: string;
    memo?: string;
  }): Promise<CallResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/binding/transfer', { body }),
      this.retry,
    );
  }

  /**
   * `personal_account` only: the transaction to install the wallet contract on
   * your own account and add the executor — assembled here, signed by you with
   * any wallet. Requires an existing `personal_account` binding.
   *
   * Answers `409` if the account already runs ANY contract: deploying over one
   * would not clear its state.
   */
  getBindingSetup(): Promise<BindingSetupResponse> {
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/binding/setup', {
          params: { query: { kind: 'personal_account' as const } },
        }),
      this.retry,
    );
  }

  // ------- Wallet write -------

  call(opts: CallRequest & Idempotent): Promise<CallResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/call', {
          body: body as CallRequest,
          headers,
        }),
      this.retry,
    );
  }

  transfer(opts: TransferRequest & Idempotent): Promise<CallResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/transfer', {
          body: body as TransferRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Irreversibly delete the wallet account, sweeping its **entire** NEAR
   * balance to `beneficiary` (NEAR's native `DeleteAccount`), revoking all API
   * keys, and marking the wallet deleted. The beneficiary cannot be the
   * wallet's own account and the wallet must have a non-zero on-chain balance.
   * On a multisig wallet the response is `status=pending_approval` with an
   * `approval_id` and `request_hash` for the approval flow.
   */
  delete(opts: DeleteRequest & Idempotent): Promise<DeleteResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/delete', {
          body: body as DeleteRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Register storage on a NEP-141 token contract so `accountId` (defaults to
   * the wallet's own NEAR address) can hold that token. Idempotent: returns
   * `already_registered: true` without signing when the account is already
   * registered. The wallet must have NEAR to pay gas when a transaction is
   * required.
   */
  storageDeposit(opts: StorageDepositRequest & Idempotent): Promise<StorageDepositResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/storage-deposit', {
          body: body as StorageDepositRequest,
          headers,
        }),
      this.retry,
    );
  }

  intentsDeposit(opts: IntentsDepositRequest & Idempotent): Promise<IntentsDepositResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/intents/deposit', {
          body: body as IntentsDepositRequest,
          headers,
        }),
      this.retry,
    );
  }

  withdraw(opts: WithdrawRequest & Idempotent): Promise<WithdrawResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/intents/withdraw', {
          body: body as WithdrawRequest,
          headers,
        }),
      this.retry,
    );
  }

  /** Transfer inside NEAR Intents to another account's intents balance — gasless, stays inside the intents pool (not a withdrawal). */
  intentsTransfer(opts: IntentsTransferRequest & Idempotent): Promise<WithdrawResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/intents/transfer', {
          body: body as IntentsTransferRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Register storage on a NEP-141 token contract for `account_id` (defaults to
   * the wallet's own NEAR account), paid from the wallet's wNEAR inside NEAR
   * Intents — gasless, no native NEAR needed. The amount is the token's
   * storage minimum. `already_registered: true` means nothing was paid;
   * `success` means the account is registered; `processing` carries a
   * `poll_url` until it is.
   */
  intentsStorageDeposit(
    opts: IntentsStorageDepositRequest & Idempotent,
  ): Promise<IntentsStorageDepositResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/intents/storage-deposit', {
          body: body as IntentsStorageDepositRequest,
          headers,
        }),
      this.retry,
    );
  }

  withdrawDryRun(opts: WithdrawRequest): Promise<DryRunResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/intents/withdraw/dry-run', { body: opts }),
      this.retry,
    );
  }

  swap(opts: SwapRequest & Idempotent): Promise<SwapResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/intents/swap', {
          body: body as SwapRequest,
          headers,
        }),
      this.retry,
    );
  }

  swapQuote(opts: SwapRequest): Promise<SwapQuoteResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/intents/swap/quote', { body: opts }),
      this.retry,
    );
  }

  // ------- EVM signing -------

  /**
   * Sign EIP-712 v4 typed data with the wallet's EVM (secp256k1) key — e.g. a
   * Polymarket CLOB order. The digest is computed server-side from `typed_data`;
   * `ecrecover` over it returns `getAddress(chain)`'s address. Off-chain: returns
   * the 65-byte signature only (no broadcast). Gated by the `evm_sign` capability.
   */
  evmSignTypedData(opts: EvmSignTypedDataRequest): Promise<EvmSignResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/evm/sign-typed-data', { body: opts }),
      this.retry,
    );
  }

  /**
   * Sign an EIP-191 `personal_sign` message with the wallet's EVM key (used for
   * venue L1 auth, e.g. deriving a CLOB API key). `message` is signed per
   * `encoding`: `"utf8"` (default) signs its UTF-8 bytes; `"hex"` treats it as
   * hex and signs the decoded bytes. Gated by the `evm_sign` capability.
   */
  evmSignMessage(opts: EvmSignMessageRequest): Promise<EvmSignResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/evm/sign-message', { body: opts }),
      this.retry,
    );
  }

  /**
   * Sign a raw EVM transaction with the wallet's EVM key. Pass the **serialized
   * unsigned transaction** in `unsigned_tx` (e.g. viem `serializeTransaction(tx)`);
   * we keccak256-hash and sign it. We do NOT assemble the tx, manage nonce/gas, or
   * broadcast — assemble the final signed tx (yParity = v − 27 for EIP-1559) and
   * broadcast it yourself. Gated by the `evm_sign.raw_tx` sub-capability (default-OFF).
   */
  evmSignTransaction(opts: EvmSignTransactionRequest): Promise<EvmSignResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/evm/sign-transaction', { body: opts }),
      this.retry,
    );
  }

  /**
   * Sign a generic NEP-413 message (e.g. dApp login). Gated by the
   * `sign_message` capability (recipient default-DENY allowlist; `intents.*`
   * excluded). `format` is NEP-413 only — `format:"raw"` is rejected; for
   * OutLayer NEAR-key auth use {@link authSign}.
   */
  signMessage(opts: SignMessageRequest): Promise<SignMessageResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/sign-message', { body: opts }),
      this.retry,
    );
  }

  /**
   * Produce an OutLayer NEAR-key auth signature (Bearer `near:` token,
   * `POST /register`, or `PUT /api-key` from a deterministic wallet's own key).
   *
   * The keystore builds the exact `<prefix>:<seed>:<ts>` challenge with a fresh
   * **server** timestamp and signs it raw ed25519 — you do not supply the
   * timestamp. Send the returned `auth_message` verbatim. `purpose: 'api-key'`
   * takes `key_hash`, the sha256 of the key being registered, and the
   * challenge names it: the signature registers that key and no other.
   * `vault_id` is valid for `bearer` and `api-key`.
   */
  authSign(opts: AuthSignRequest): Promise<AuthSignResponse> {
    return runWithRetry(() => this.client.POST('/wallet/v1/auth-sign', { body: opts }), this.retry);
  }

  // ------- Cross-chain deposit (via 1Click / NEAR Intents) -------

  /**
   * Create a one-time deposit address on a source chain via 1Click / NEAR
   * Intents. Send funds there, then poll {@link getCrossChainDepositStatus}
   * until `success`.
   */
  intentsDepositCrossChain(opts: DepositIntentRequest): Promise<DepositIntentResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/intents/deposit/cross-chain', { body: opts }),
      this.retry,
    );
  }

  /** Poll a cross-chain deposit's status (lazily refreshed against 1Click). */
  getCrossChainDepositStatus(intentId: string): Promise<DepositStatusResponse> {
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/intents/deposit/cross-chain/status', {
          params: { query: { id: intentId } },
        }),
      this.retry,
    );
  }

  /**
   * List this wallet's cross-chain deposits, most recent first. Unlike
   * {@link getCrossChainDepositStatus}, this does NOT lazily refresh in-flight
   * deposits against 1Click — statuses are read as last persisted. `limit` is
   * capped at 100 server-side (default 20).
   */
  listCrossChainDeposits(
    opts: { limit?: number; offset?: number } = {},
  ): Promise<DepositStatusResponse[]> {
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/intents/deposit/cross-chain/list', { params: { query: opts } }),
      this.retry,
    );
  }

  /**
   * @deprecated Use {@link intentsDepositCrossChain}. Thin wrapper kept for
   * backward compatibility; delegates to the canonical method.
   */
  createDepositIntent(opts: DepositIntentRequest): Promise<DepositIntentResponse> {
    return this.intentsDepositCrossChain(opts);
  }

  /**
   * @deprecated Use {@link getCrossChainDepositStatus}. Thin wrapper kept for
   * backward compatibility; delegates to the canonical method.
   */
  getDepositStatus(intentId: string): Promise<DepositStatusResponse> {
    return this.getCrossChainDepositStatus(intentId);
  }

  /**
   * @deprecated Use {@link listCrossChainDeposits}. Thin wrapper kept for
   * backward compatibility; delegates to the canonical method.
   */
  listDeposits(opts: { limit?: number; offset?: number } = {}): Promise<DepositStatusResponse[]> {
    return this.listCrossChainDeposits(opts);
  }

  // ------- Limit orders (a swap rested at the owner's price) -------

  /**
   * Rest a limit order on 1Click, funded from the wallet's intents balance.
   * `quantity` is in the base asset's smallest units; `price` is quote per one
   * WHOLE base, a positive decimal string as 1Click reads it. Filled output goes to `recipient` (this
   * wallet's own intents balance when omitted); the unfilled remainder always
   * comes back to this wallet. MAINNET only.
   *
   * A thin door onto 1Click's orders: the request carries its parameters and
   * the answer is its order — snake_case field names, lower-case enumerated
   * values, nothing renamed. `is_payout_status_final` is the ONLY terminal
   * signal; `fill_status` alone is not, and a `pending_cancel` order may still
   * fill a last slice.
   *
   * The wallet authorises the order ONCE, here — the payout happens later, with
   * no further signature — and a price through the market fills at once. It is
   * therefore gated like an exit: the default-DENY `limit_order` capability and
   * transaction type, the address rules on `recipient`, and the per-token
   * amount limit. On a multisig wallet the answer is a
   * {@link LimitOrderPendingApproval}. When the funding transfer is not
   * confirmed in time the answer is a {@link LimitOrderProcessing}
   * (`status: 'processing'`, `order_id`, `poll_url`): not an error and not to
   * be retried — the request settles on its own. Tell the three apart by
   * `status` (absent on a created order).
   */
  createLimitOrder(
    opts: LimitOrderCreateRequest & Idempotent,
  ): Promise<LimitOrderCreated | LimitOrderPendingApproval | LimitOrderProcessing> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/limit-orders', {
          body: body as LimitOrderCreateRequest,
          headers,
        }),
      this.retry,
    );
  }

  /** One order. Read from 1Click while it is working, from the record once it has finished. 404 for an order that is not this wallet's. */
  getLimitOrder(orderId: string): Promise<LimitOrder> {
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/limit-orders/{order_id}', {
          params: { path: { order_id: orderId } },
        }),
      this.retry,
    );
  }

  /**
   * This wallet's orders as last recorded, newest first; `open: true` → only
   * those not recorded as finished. Paged: `limit` 1..100 (default 50; more is
   * refused, not trimmed) and `offset`. The list never asks 1Click — an
   * order's record is refreshed by {@link getLimitOrder}, so poll the order
   * you are waiting on, not the list.
   */
  listLimitOrders(
    opts: { open?: boolean; limit?: number; offset?: number } = {},
  ): Promise<LimitOrder[]> {
    const query: { open?: boolean; limit?: number; offset?: number } = {};
    if (opts.open) query.open = true;
    if (opts.limit !== undefined) query.limit = opts.limit;
    if (opts.offset !== undefined) query.offset = opts.offset;
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/limit-orders', {
          params: { query },
        }),
      this.retry,
    );
  }

  /**
   * Ask 1Click to stop matching an order. Asynchronous and safe to repeat:
   * `fill_status` turns `pending_cancel`, the order is finished only once
   * `is_payout_status_final` is true, and it may still end `filled` if a last
   * slice matched. Never policy-gated — a frozen wallet can always cancel.
   */
  cancelLimitOrder(orderId: string): Promise<LimitOrder> {
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/limit-orders/{order_id}/cancel', {
          params: { path: { order_id: orderId } },
        }),
      this.retry,
    );
  }

  /**
   * Ask 1Click to cancel every order of this wallet on record as not finished.
   * Never policy-gated and works on a frozen wallet with the same API key: a
   * freeze stops new orders but cancels nothing and revokes no key, so this is
   * how resting orders are cleared after one.
   * One call covers at most 50 orders, oldest first; `complete: false` means
   * some cancel did not go through or `remaining` orders were not reached —
   * call again. `offset` steps over a batch that keeps failing (such a call
   * never answers `complete: true`: the skipped orders are still resting).
   * `limit` (1..50) is how many orders one call asks about: when 1Click is slow
   * the call fails with `chain_unavailable` after about a minute, keeping the
   * cancels already accepted — call again with a smaller `limit`.
   */
  cancelAllLimitOrders(
    opts: { offset?: number; limit?: number } = {},
  ): Promise<LimitOrderCancelAllResponse> {
    const query: { offset?: number; limit?: number } = {};
    if (opts.offset !== undefined) query.offset = opts.offset;
    if (opts.limit !== undefined) query.limit = opts.limit;
    return runWithRetry(
      () => this.client.POST('/wallet/v1/limit-orders/cancel-all', { params: { query } }),
      this.retry,
    );
  }

  // ------- Payment checks (agent-to-agent gasless payments) -------

  /**
   * Create a payment check: moves intents balance to a fresh ephemeral account
   * and returns its private key as `check_key`. Whoever holds `check_key` can
   * {@link claimPaymentCheck}; the creator can {@link reclaimPaymentCheck}.
   * Gated by the default-DENY `payment_check` capability + per-tx amount cap
   * (NOT multisig). Fund the wallet's intents balance first via
   * {@link intentsDeposit}.
   *
   * `status` is `unclaimed` once the funding settled, or `creating` (with a
   * `poll_url`) while it is unconfirmed — the `check_key` comes back either
   * way, and it is the only copy.
   */
  createPaymentCheck(
    opts: PaymentCheckCreateRequest & Idempotent,
  ): Promise<PaymentCheckCreateResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/payment-check/create', {
          body: body as PaymentCheckCreateRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Create 1-10 payment checks in one call. Same security model as
   * {@link createPaymentCheck}; each check answers as that does. A batch that
   * stops part way lists the checks it created, and `error` says why the rest
   * were not.
   */
  batchCreatePaymentChecks(
    opts: PaymentCheckBatchCreateRequest & Idempotent,
  ): Promise<PaymentCheckBatchCreateResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/payment-check/batch-create', {
          body: body as PaymentCheckBatchCreateRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Claim a payment check into this wallet's intents balance using its
   * `check_key`. Signed by the ephemeral key (not the keystore). Omit `amount`
   * for a full claim or pass a partial amount in minimal units.
   *
   * `status: 'processing'` (with `request_id` and `poll_url`) means the
   * transfer was handed over and is not confirmed yet: poll the request, do not
   * claim again.
   */
  claimPaymentCheck(
    opts: PaymentCheckClaimRequest & Idempotent,
  ): Promise<PaymentCheckClaimResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/payment-check/claim', {
          body: body as PaymentCheckClaimRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Reclaim a payment check this wallet created (by `check_id`) back to its own
   * intents balance — cancel an unclaimed check. Omit `amount` for a full
   * reclaim or pass a partial amount. Answers `processing` as
   * {@link claimPaymentCheck} does.
   */
  reclaimPaymentCheck(
    opts: PaymentCheckReclaimRequest & Idempotent,
  ): Promise<PaymentCheckReclaimResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/payment-check/reclaim', {
          body: body as PaymentCheckReclaimRequest,
          headers,
        }),
      this.retry,
    );
  }

  /** Get a payment check's lifecycle status by `check_id` (creator-scoped). */
  getPaymentCheckStatus(checkId: string): Promise<PaymentCheckStatusResponse> {
    return runWithRetry(
      () =>
        this.client.GET('/wallet/v1/payment-check/status', {
          params: { query: { check_id: checkId } },
        }),
      this.retry,
    );
  }

  /**
   * List payment checks this wallet created, most recent first. Optional
   * `status` filter accepts stored statuses plus the virtual `expired`. `limit`
   * is capped at 100 server-side (default 50).
   */
  listPaymentChecks(
    opts: { status?: string; limit?: number; offset?: number } = {},
  ): Promise<PaymentCheckListResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/payment-check/list', { params: { query: opts } }),
      this.retry,
    );
  }

  /**
   * Inspect a payment check by its `check_key` without claiming — returns the
   * live on-chain balance plus stored metadata. Use before
   * {@link claimPaymentCheck} to see what a key is worth.
   */
  peekPaymentCheck(opts: PaymentCheckPeekRequest): Promise<PaymentCheckPeekResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/payment-check/peek', { body: opts }),
      this.retry,
    );
  }

  // ------- The nonce-0 key: trial, sponsor code -------

  /**
   * Claim the wallet's trial: a payment key (nonce 0) good for a number of
   * connector calls in the wallet's first week. The key is derived from the
   * wallet's master, so {@link getPaymentKey} reads it again — nothing needs
   * storing. A `trial_already_claimed` refusal means the wallet already has it
   * (also after a retry whose first attempt landed): read it with
   * {@link getPaymentKey}.
   */
  claimTrialKey(): Promise<TrialKeyResponse> {
    return runWithRetry(() => this.client.POST('/trial-key'), this.retry);
  }

  /**
   * The wallet's nonce-0 key — the trial's, or a sponsor code's — derived
   * again, as many times as asked. Send `payment_key` as `X-Payment-Key`.
   */
  getPaymentKey(): Promise<PaymentKeyResponse> {
    return runWithRetry(() => this.client.GET('/wallet/v1/payment-key'), this.retry);
  }

  /**
   * Redeem a sponsor code (`spn_…`): the sponsor's subscription lands on the
   * wallet's nonce-0 key, created if absent, converting the trial. A second
   * redeem of a code the key already carries changes nothing and answers the
   * state the key has, so a retry is safe. A code that cannot be redeemed is
   * `sponsor_code_invalid`, whatever the reason.
   */
  redeemSponsorCode(code: string): Promise<SponsorshipResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/sponsorship', { body: { code } }),
      this.retry,
    );
  }

  // ------- Async request tracking -------

  getRequest(id: string): Promise<RequestStatusResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/requests/{id}', { params: { path: { id } } }),
      this.retry,
    );
  }

  listRequests(
    opts: { type?: RequestType; status?: RequestStatus; limit?: number; offset?: number } = {},
  ): Promise<RequestListResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/requests', { params: { query: opts } }),
      this.retry,
    );
  }

  // ------- Confidential Intents (Defuse confidential shard) -------
  //
  // Operate on the confidential shard (`intents.far` on a private NEAR shard,
  // no public RPC). Mirror the public /intents/* methods in shape — same
  // wk_ API key, no extra signing. Async actions return a `request_id` to poll
  // via getRequest(); read-only quotes return immediately.
  //
  // All routes return 503 service_unavailable unless the deployment has
  // ENABLE_CONFIDENTIAL_INTENTS + the confidential partner agreement. See the
  // coordinator's CONFIDENTIAL_INTENTS.md for the mental model and threat model.

  /** SHIELD — move the wallet's public intents balance into the confidential shard. */
  confidentialShield(
    opts: ConfidentialShieldRequest & Idempotent,
  ): Promise<ConfidentialOpResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/confidential/shield', {
          body: body as ConfidentialShieldRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * @deprecated Use {@link confidentialShield}. Thin wrapper kept for backward
   * compatibility; delegates to the canonical method.
   */
  confidentialDeposit(
    opts: ConfidentialShieldRequest & Idempotent,
  ): Promise<ConfidentialOpResponse> {
    return this.confidentialShield(opts);
  }

  /** UNSHIELD — move the confidential balance back to the public intents balance. */
  confidentialUnshield(
    opts: ConfidentialUnshieldRequest & Idempotent,
  ): Promise<ConfidentialOpResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/confidential/unshield', {
          body: body as ConfidentialUnshieldRequest,
          headers,
        }),
      this.retry,
    );
  }

  /**
   * Withdraw a confidential balance to an external chain. `chain="near"`
   * delivers native NEAR to the named account via 1Click's `native_withdraw`
   * (use {@link confidentialUnshield} to return funds to your own public balance).
   */
  confidentialWithdraw(
    opts: ConfidentialWithdrawRequest & Idempotent,
  ): Promise<ConfidentialOpResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/confidential/withdraw', {
          body: body as ConfidentialWithdrawRequest,
          headers,
        }),
      this.retry,
    );
  }

  /** Quote a confidential withdraw without signing or submitting. Read-only. */
  confidentialWithdrawDryRun(opts: ConfidentialWithdrawRequest): Promise<SwapQuoteResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/confidential/withdraw/dry-run', { body: opts }),
      this.retry,
    );
  }

  /** Private transfer to another account's confidential balance — no public-chain trace. */
  confidentialTransfer(
    opts: ConfidentialTransferRequest & Idempotent,
  ): Promise<ConfidentialOpResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/confidential/transfer', {
          body: body as ConfidentialTransferRequest,
          headers,
        }),
      this.retry,
    );
  }

  /** Swap between two distinct assets inside the confidential shard. */
  confidentialSwap(opts: ConfidentialSwapRequest & Idempotent): Promise<ConfidentialOpResponse> {
    const { idempotencyKey, answerWithinSeconds, ...body } = opts;
    const headers = idempotencyHeader(idempotencyKey, answerWithinSeconds);
    return runWithRetry(
      () =>
        this.client.POST('/wallet/v1/confidential/swap', {
          body: body as ConfidentialSwapRequest,
          headers,
        }),
      this.retry,
    );
  }

  /** Quote a confidential swap without executing. Read-only. */
  confidentialSwapQuote(opts: ConfidentialSwapRequest): Promise<SwapQuoteResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/confidential/swap/quote', { body: opts }),
      this.retry,
    );
  }

  /**
   * Cross-chain deposit into the confidential shard (quote only) via 1Click /
   * NEAR Intents: returns a one-time `deposit_address`. Send funds there
   * out-of-band, then poll getRequest(). The wallet's NEAR address never
   * touches the public side — the most private way to fund a confidential
   * balance.
   */
  confidentialDepositCrossChain(
    opts: ConfidentialDepositIntentRequest,
  ): Promise<ConfidentialDepositIntentResponse> {
    return runWithRetry(
      () => this.client.POST('/wallet/v1/confidential/deposit/cross-chain', { body: opts }),
      this.retry,
    );
  }

  /**
   * @deprecated Use {@link confidentialDepositCrossChain}. Thin wrapper kept
   * for backward compatibility; delegates to the canonical method.
   */
  confidentialDepositIntent(
    opts: ConfidentialDepositIntentRequest,
  ): Promise<ConfidentialDepositIntentResponse> {
    return this.confidentialDepositCrossChain(opts);
  }

  /**
   * Read confidential balance(s) from the private shard.
   * - Pass `{ token }` to get a single balance ({@link ConfidentialBalanceResponse}).
   * - Omit to get the full list ({@link ConfidentialBalancesResponse}).
   *
   * Narrow on `'balances' in result` to discriminate the union.
   */
  confidentialBalance(
    opts: { token?: string } = {},
  ): Promise<ConfidentialBalanceResponse | ConfidentialBalancesResponse> {
    return runWithRetry(
      () => this.client.GET('/wallet/v1/confidential/balance', { params: { query: opts } }),
      this.retry,
    );
  }
}
