/**
 * The operation routes of one wallet contract: ask for an operation, check
 * what the enclave prepared, sign the agent's half last, relay.
 */

import { NETWORK_BASE_URLS, type Network, resolveNetwork } from '../http.js';
import { toHex } from './bytes.js';
import { CustodyError } from './errors.js';
import { type AgentKey, type Half, verifyTeeHalf } from './keys.js';
import {
  type Operation,
  type RequestMessage,
  checkDecimalFields,
  messageIsFor,
  requestHash,
} from './message.js';
import { checkRoute } from './route.js';

/** The path every operation is asked for at, and the root of the others. */
export const OPERATION_PATH = '/wallet/contract/v1/operations';

/** Where an operation stands. */
export interface OperationState {
  /** The agent's own id of the operation. */
  id: string;
  status: 'pending_approval' | 'awaiting_signature' | 'relayed' | 'success' | 'failed' | 'closed';
  request_hash: string;
  /** `pending_approval`: the vote the approvers cast on. */
  approval_id?: string;
  /** `awaiting_signature`: the wallet contract's request. */
  message?: RequestMessage;
  /** `awaiting_signature`: the TEE's half, its public key and its signature. */
  tee_half?: Half;
  tx_hash?: string;
  /** `success`, `failed`: what the chain answered. */
  result?: unknown;
  /** `closed`: why. */
  reason?: string;
  /** A swap or a withdrawal to another chain: what 1Click quoted. */
  quote?: {
    amount_in: string;
    amount_out: string;
    min_amount_out: string;
    deadline?: string;
    time_estimate?: number | null;
  };
  /** A swap or a withdrawal to another chain, once sent: 1Click's status of the route. */
  route_status?: string;
}

export interface WalletContractOptions {
  /** The wallet contract's account: who the agent is. */
  account: string;
  key: AgentKey;
  /**
   * The network the wallet contract is on. Without it, `OUTLAYER_NETWORK`
   * from the environment, and `mainnet` when that is unset.
   */
  network?: Network;
  /** The network's API (`https://api.outlayer.ai` on mainnet) by default. */
  baseUrl?: string;
  /**
   * The hash of the TEE's public key in the contract's pair, in hex: the
   * second half of the contract's `w_public_key`, as {@link collectSetup}
   * returned it. The TEE's half of every request carries its public key; the
   * key is held to this hash and the half is verified under it before the
   * agent signs, so the agent signs only what the enclave has held to the
   * owner's policy.
   */
  teeKeyHash: string;
  /**
   * 1Click's API, `https://1click.chaindefuser.com` by default: where the
   * route of a swap and of a withdrawal to another chain is read before the
   * agent signs. Never one the API names.
   */
  oneClickUrl?: string;
  /**
   * The most slippage a 1Click quote may carry, in basis points: 100 (1%) by
   * default, what the API asks 1Click for.
   */
  maxSlippageBps?: number;
  fetch?: typeof fetch;
}

/**
 * The operations of one wallet contract, each request signed by the agent's
 * key.
 */
export class WalletContract {
  private readonly baseUrl: string;
  private readonly network: Network;
  private readonly fetch: typeof fetch;
  /** The request this client signed under each id, by its hash. */
  private readonly signed = new Map<string, string>();

  constructor(private readonly options: WalletContractOptions) {
    if (typeof options.teeKeyHash !== 'string' || !/^[0-9a-f]{64}$/.test(options.teeKeyHash)) {
      throw new CustodyError(
        "`teeKeyHash` is the hash of the TEE's key of the wallet contract's pair: 32 bytes in lowercase hex",
      );
    }
    if (options.teeKeyHash === options.key.keyHash) {
      throw new CustodyError(
        "`teeKeyHash` is the hash of the agent's own key: a wallet contract's pair is two keys",
      );
    }
    this.network = resolveNetwork(options.network);
    this.baseUrl = (options.baseUrl ?? NETWORK_BASE_URLS[this.network]).replace(/\/+$/, '');
    this.fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  private async send<T = OperationState>(
    method: 'GET' | 'POST',
    path: string,
    body: string,
  ): Promise<T> {
    const headers = this.options.key.signRequest({
      account: this.options.account,
      method,
      path,
      body,
      timestamp: Math.floor(Date.now() / 1000),
      nonce: globalThis.crypto.getRandomValues(new Uint8Array(16)),
    });
    // A request that got no answer is this client's error too, and says what
    // is not known: whether the API took it.
    let response: Response;
    let text: string;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...headers,
          ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
        },
        ...(method === 'POST' ? { body } : {}),
      });
      text = await response.text();
    } catch (error) {
      throw new CustodyError(
        `${method} ${path} got no answer (${error instanceof Error ? error.message : String(error)}): it may or may not have reached the API`,
      );
    }
    let answer: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(text);
      // an answer that is not an object carries no field: read as an empty one
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        answer = parsed as Record<string, unknown>;
      }
    } catch {
      // not JSON: reported below as it came
    }
    if (!response.ok) {
      const code = typeof answer.error === 'string' ? answer.error : undefined;
      throw new CustodyError(
        typeof answer.message === 'string' ? answer.message : text || response.statusText,
        code,
        response.status,
        code === 'operation_waiting' && typeof answer.waiting_operation_id === 'string'
          ? { waitingOperationId: answer.waiting_operation_id }
          : undefined,
      );
    }
    return answer as unknown as T;
  }

  /**
   * The state the API answered for the operation `id`, refused when it names
   * another id: what this client signed is recorded by id, so an answer under
   * another one would let a second request be signed for the same operation.
   */
  /**
   * `id` as it enters a signed path: 1 to 64 characters of `A-Z a-z 0-9 _ -`,
   * the API's own rule. Anything else (`..`, `/`, `?`) would sign another path.
   */
  private static checkedId(id: unknown): string {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
      throw new CustodyError(
        'an operation id is 1 to 64 characters of letters, digits, `_` and `-`; nothing was signed',
      );
    }
    return id;
  }

  private held(id: string, state: OperationState): OperationState {
    if (state.id !== id) {
      throw new CustodyError(
        `the API answered for the operation \`${String(state.id)}\`, not for \`${id}\` that was asked for; nothing was signed`,
      );
    }
    return state;
  }

  /**
   * Ask for an operation under `id`. Asking again under the same id continues
   * the same operation: after its approvers voted, this is how it goes on.
   * An answer that names another id is refused.
   */
  async ask(id: string, op: Operation): Promise<OperationState> {
    WalletContract.checkedId(id);
    checkDecimalFields(op);
    return this.held(id, await this.send('POST', OPERATION_PATH, JSON.stringify({ id, op })));
  }

  /**
   * The operations under way: waiting for the approvers, for this agent's
   * half, or for the chain's answer. Newest first. What an agent that
   * restarted picks up from.
   */
  async list(): Promise<OperationState[]> {
    const answer = await this.send<{ operations: OperationState[] }>('GET', OPERATION_PATH, '');
    return answer.operations;
  }

  /** Where the operation `id` stands. An answer that names another id is refused. */
  async get(id: string): Promise<OperationState> {
    WalletContract.checkedId(id);
    return this.held(id, await this.send('GET', `${OPERATION_PATH}/${id}`, ''));
  }

  /**
   * Sign the agent's half of a prepared operation and send it. Refuses a
   * request that is not the operation `op`, is not this wallet contract's on
   * its network, is dated in the future or past the contract's timeout,
   * does not carry the TEE's half, or is a second request under an id this
   * client has signed for: one id is one move. `state` is the answer of
   * {@link ask} or {@link get} for the agent's own id, which hold the answer
   * to that id; a state of {@link list} carries the id the API gave it. A
   * swap and a withdrawal to
   * another chain are signed only when 1Click's own quote for the deposit
   * address is the operation (`checkRoute`); an unreachable 1Click signs
   * nothing. The answer is held to the same id: an outcome under another id
   * is not this operation's.
   */
  async relay(state: OperationState, op: Operation): Promise<OperationState> {
    WalletContract.checkedId(state.id);
    const msg = state.message;
    if (state.status !== 'awaiting_signature' || !msg || !state.tee_half) {
      throw new CustodyError(
        `the operation \`${state.id}\` is \`${state.status}\`: there is nothing to sign`,
      );
    }
    const teeHalf = state.tee_half;
    checkDecimalFields(op);
    // An answer in another shape than a request is refused as one, not as a
    // fault of the runtime: what is read here is the API's word.
    const read = <T>(what: string, check: () => T): T => {
      try {
        return check();
      } catch (error) {
        if (error instanceof CustodyError) throw error;
        throw new CustodyError(
          `${what} returned for \`${state.id}\` cannot be read (${error instanceof Error ? error.message : String(error)}); nothing was signed`,
        );
      }
    };
    if (
      !read('the request, or the operation it is held to,', () =>
        messageIsFor(msg, op, this.options.account, this.network),
      )
    ) {
      throw new CustodyError(
        `the request returned for \`${state.id}\` is not the operation that was asked for on ${this.network}, made now; it was not signed`,
      );
    }
    if (!read("the TEE's half", () => verifyTeeHalf(msg, teeHalf, this.options.teeKeyHash))) {
      throw new CustodyError(
        `the TEE's half returned for \`${state.id}\` is not valid; nothing was signed`,
      );
    }
    const hash = toHex(read('the request', () => requestHash(msg)));
    const before = this.signed.get(state.id);
    if (before !== undefined && before !== hash) {
      throw new CustodyError(
        `another request was already signed for \`${state.id}\`; this one was not signed`,
      );
    }
    // The route is checked before the first signature of this request. Sent
    // again (a relay whose answer was lost), the same request is the one
    // already checked and signed, and its deposit address may have its
    // deposit by now.
    if (before === undefined) {
      await checkRoute(msg, op, this.options.account, {
        fetch: this.fetch,
        ...(this.options.oneClickUrl ? { oneClickUrl: this.options.oneClickUrl } : {}),
        ...(this.options.maxSlippageBps !== undefined
          ? { maxSlippageBps: this.options.maxSlippageBps }
          : {}),
      });
    }
    this.signed.set(state.id, hash);
    const outcome = await this.send<OperationState>(
      'POST',
      `${OPERATION_PATH}/${state.id}/relay`,
      JSON.stringify({ agent_half: this.options.key.signHalf(msg) }),
    );
    if (outcome.id !== state.id) {
      throw new CustodyError(
        `the API answered the relay of \`${state.id}\` for the operation \`${String(outcome.id)}\`; the half was sent, so read where \`${state.id}\` stands with \`get\``,
      );
    }
    return outcome;
  }

  /**
   * Ask for `op` under `id` and, when it is prepared, sign and relay it.
   * Returns where the operation stands: `pending_approval` when it waits for
   * approvers (call again with the same id after they voted), otherwise the
   * outcome.
   */
  async run(id: string, op: Operation): Promise<OperationState> {
    const state = await this.ask(id, op);
    return state.status === 'awaiting_signature' ? this.relay(state, op) : state;
  }
}
