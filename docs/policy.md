# Policy management

A wallet without a policy is unrestricted. A wallet with a policy enforces every rule **inside the TEE**, before signing. This means even if the coordinator or the operator's infrastructure is fully compromised, an attacker cannot bypass the rules.

This page covers the policy schema, the on-chain storage flow, and common patterns.

## Schema

```ts
type PolicyRules = {
  limits?: {
    per_transaction?: { [tokenId: string]: string }; // amount in smallest unit
    hourly?:          { [tokenId: string]: string };
    daily?:           { [tokenId: string]: string };
    monthly?:         { [tokenId: string]: string };
  };
  addresses?: {
    mode: 'whitelist' | 'blacklist' | 'none';
    list: string[];
    unlisted?: 'refuse' | 'ask';   // whitelist only: a payment off the list is refused (default) or waits for approval
  };
  transaction_types?: Array<
    | 'transfer'                 // native NEAR
    | 'call'                     // a contract call
    | 'delete'                   // delete the wallet's account
    | 'withdraw'                 // out of NEAR Intents (also spelled 'intents_withdraw')
    | 'intents_transfer'         // inside NEAR Intents
    | 'intents_storage_deposit'  // a token registration paid from the intents balance
    | 'cross_chain_withdraw'     // to another chain; needs its capability too
    | 'swap'                     // also spelled 'intents_swap'; needs its capability too
    | 'limit_order'              // needs its capability too
    | 'payment_check'            // needs its capability too
    | 'confidential'             // needs its capability too
    | 'raw'                      // raw signing; needs its capability too
  >;
  time_restrictions?: {
    timezone?: 'UTC';          // the only zone; any other refuses every operation
    allowed_hours?: [number, number]; // [start, end), hours 0..23 in UTC; [22, 6] wraps midnight
    allowed_days?:  number[];  // 1 = Monday … 7 = Sunday
  };
  rate_limit?: { max_per_hour: number };
  recipients?: Array<{
    address: string;   // matched as addresses.list matches; must pass the address list
    exempt: true;      // a payment on NEAR to it is outside the limits, the hourly count and the approvals
  }>;
};

type ApprovalConfig = {
  threshold: { required: number };               // approvals needed
  approvers: Array<{ id: string; pubkey?: string; role?: 'admin' | 'signer' }>; // id = NEAR account; role is a label, all approvers are equal
  excluded_types?: string[];                     // op types that never wait
  auto_up_to?: {                                 // total that leaves without approval, per window and token
    hourly?:  { [tokenId: string]: string };
    daily?:   { [tokenId: string]: string };
    monthly?: { [tokenId: string]: string };
  };
  locked?: boolean;                              // later policy changes need the approvers' quorum
};
```

`"*"` as a token ID matches all tokens in `limits`; `auto_up_to` names each token and has no `"*"`. Amount strings are in the token's smallest unit — yoctoNEAR for NEAR, satoshis-equivalent for tokens with custom decimals.

`recipients` lists exempt addresses. A payment on NEAR to one — `transfer`,
`withdraw` to that account, `intents_transfer` — is not counted in `limits`,
not held to the hourly count and not put before the approvers. The freeze,
`transaction_types`, the tokens, the address list, `time_restrictions` and the
capabilities still apply. A withdrawal to another chain and a `call` aimed at
the address (an `ft_transfer` of a NEP-141 token from the wallet's NEAR
account included) are counted. An entry for an address the address list
refuses, an address named twice and `exempt: false` are refused when the
policy is stored. Every payment is recorded under its recipient, and the
exempt ones are taken off the totals when an operation is judged: the `usage`
of `policy.get()` is the gross total.

## EVM signing capability (`evm_sign`)

EVM signing — `evmSignTypedData` (EIP-712), `evmSignMessage` (EIP-191), and
`evmSignTransaction` (raw tx) — is gated by the `evm_sign` capability:

```ts
type EvmSignCapability = {
  allowed?: boolean; // default false (DENY) under a policy — set true to permit
  raw_tx?:  boolean; // default false — gates evmSignTransaction only
};
```

How `evm_sign` behaves:

- **Default-DENY under a policy.** Like every other fund-moving capability
  (raw_sign, swap, cross_chain_withdraw, …), a policy must explicitly set
  `evm_sign.allowed: true` to permit signing. `sign_message` is the only
  default-allow capability. A wallet with **no policy at all** is unrestricted.
- **`raw_tx` defaults OFF.** With `allowed: true`, base `evm_sign` covers EIP-712
  typed data and EIP-191 messages; signing an arbitrary serialized transaction is
  gated by the separate `raw_tx` sub-flag, which must be explicitly enabled to
  allow `evmSignTransaction`.

`requires_approval` is **not** supported for `evm_sign` — the keystore signs
EVM payloads synchronously and never queues them for multisig.

> **⚠️ An EIP-712 signature is itself fund-moving.** Typed-data structs like
> EIP-3009 `TransferWithAuthorization` (≈ a transfer) and EIP-2612 `Permit`
> (≈ an approval) move funds purely off-chain — anyone holding such a signature can
> relay it on-chain. Granting `evm_sign` therefore grants full authority over the
> wallet's EVM-address float (bounded to whatever you've bridged to that `0x`
> address — the NEAR-intents balance is never exposed to any EVM signature). The
> `raw_tx` kill-switch does **not** contain typed-data drains; this is exactly why
> `evm_sign` is opt-in (default-DENY).

## Storage model

The policy is stored **on-chain in encrypted form**. Only the keystore TEE can decrypt it. The controller (the NEAR account that first set the policy) is recorded on-chain and can update or freeze the policy's entry without going through any API. An agent with a wallet contract has two entries, each frozen and locked on its own ([Freezing a wallet](#freezing-a-wallet-emergency-stop)).

Flow:

```
encrypt (SDK) → sign (SDK) → store_wallet_policy() (NEAR tx by controller) → invalidate cache (SDK)
```

## Setting a policy

```ts
import { OutlayerClient } from '@outlayer/sdk';
import { connect, keyStores } from 'near-api-js';

const client = new OutlayerClient({ apiKey });

// 1. Encrypt the policy
const encrypted = await client.policy.encrypt({
  wallet_id: walletId,
  rules: {
    limits: {
      per_transaction: { '*': '10000000000000000000000000' }, // 10 NEAR
      daily: { '*': '100000000000000000000000000' },          // 100 NEAR/day
    },
    addresses: { mode: 'whitelist', list: ['bob.near', 'dex.near'] },
    rate_limit: { max_per_hour: 60 },
  },
});
// → { encrypted_base64, wallet_pubkey }

// 2. Sign it for the account that will send the transaction
const sig = await client.policy.sign(encrypted.encrypted_base64, 'controller.near');
// → { signature_hex, public_key_hex, version, locked, unfreeze, valid_until, policy_hash }
//   (or `status: 'pending_approval'` when the policy on chain is locked)

if ('status' in sig) throw new Error(`locked: the approvers decide approval ${sig.approval_id}`);

// 3. Submit on-chain (your controller account, via near-api-js)
const near = await connect({ networkId: 'mainnet', keyStore: ... });
const account = await near.account('controller.near');
const storageDepositYocto = await account.viewFunction({
  contractId: 'outlayer.near',
  methodName: 'estimate_wallet_policy_cost',
  args: { wallet_pubkey: encrypted.wallet_pubkey, encrypted_data: encrypted.encrypted_base64 },
});
await account.functionCall({
  contractId: 'outlayer.near',
  methodName: 'store_wallet_policy',
  args: {
    wallet_pubkey: encrypted.wallet_pubkey,
    encrypted_data: encrypted.encrypted_base64,
    wallet_signature: sig.signature_hex,
    // inside the signature: pass exactly as answered
    version: sig.version,
    locked: sig.locked,
    unfreeze: sig.unfreeze,
    valid_until: sig.valid_until,
  },
  attachedDeposit: storageDepositYocto, // the contract's own figure for this policy
});

// 4. Tell the coordinator to drop its no-policy cache
await client.policy.invalidateCache(walletId);
```

The SDK does steps 1, 2, and 4. Step 3 is intentionally outside the SDK — it's a NEAR transaction by the controller, signed by their wallet, and the SDK should not need access to the controller's keys.

## Two policies: an agent with a wallet contract

A wallet with a wallet contract has two policies, each its own entry in the
policy contract, with its own key, version, lock, freeze, approvers, waiting
changes and spend counters:

| `policyOf` | Governs | Stored under (`wallet_pubkey`) |
|---|---|---|
| `'agent'` (the default) | what the enclave signs for the working account alone: every route of the `wk_` | the wallet's own key, `ed25519:<hex of the NEAR address>` |
| `'wallet_contract'` | what the enclave co-signs from the wallet contract: every operation of `/wallet/contract/v1/operations` | a key the enclave derives for it: `contract_policy_pubkey` of `client.getWalletContract()`, and of each wallet in the owner's wallet list (`GET /wallet/v1/owner/wallets`: null for a wallet with no wallet contract, or when it could not be read this time — ask again) |

Every policy call names the policy: `client.policy.get(policyOf)`,
`client.policy.encrypt({ …, policy_of })`, `client.policy.sign(encrypted, caller, { policyOf })`
and `client.policy.open(encryptedData, policyOf)`. Each answer names it back
(`policy_of`) with the key it is stored under (`wallet_pubkey`); `sign` throws
when the answer is for the other policy. `'wallet_contract'` on a wallet with
no wallet contract is `400 bad_request`.

- **Usage is per policy.** `policy.get('wallet_contract').usage` counts what
  left the wallet contract; `policy.get().usage` what the working account
  spent. A move from the wallet contract to the working account counts in the
  first only.
- **A wallet contract with no policy of its own** is judged by the built-in
  default, never by the agent's policy: every operation but a call to the
  intents contract. At the start the agent holds no money and the owner is
  not asked; the owner sets both policies when the agent gets money, and the
  site says so where a wallet contract is funded and where its setup ends.
- **The wallet contract's policy is the owner's.** It must be stored by the
  wallet's exit owner: stored by any other account, every operation of the
  wallet contract answers `403 policy_denied`. The agent's policy is
  enforced whoever stored it. With an owner, `controller.near` below is the
  exit owner's account.
- **Store both in one transaction**: two `store_wallet_policy` actions, one per
  policy, each with its own `wallet_pubkey`, signature and deposit, in one
  NEAR transaction, so both apply or neither does. Nothing links the two
  entries: freezing or locking one leaves the other as it was. Write the same
  approvers and lock into both if that is what you mean, and freeze or
  unfreeze both (`freeze_wallet` once per key) in one transaction, as the
  site does. A locked policy of a wallet with an owner is signed only with
  the owner's exit approvers and threshold in force, so two locked policies
  stored together have the same approvers.
- **Votes are bound to one policy.** An approver's vote names the key of the
  policy the approval is about: an operation of the wallet contract and a
  change of the wallet contract's policy are decided by that policy's
  approvers, under its key; a vote under one key releases nothing under the
  other. A locked change of either waits for its own approvers.
- **Verify each statement against its own key.** Pass the key the policy is
  stored under as `walletPubkey` to `verifyPolicyStatement`: the wallet's own
  key for `'agent'`, `contract_policy_pubkey` for `'wallet_contract'`. The
  statement's `wallet` line is that key, so a statement of one policy does
  not verify as the other.

```ts
const { contract_policy_pubkey } = await client.getWalletContract();
const agentKey = `ed25519:${nearAddress}`;
const [agentPolicy, contractPolicy] = await Promise.all([
  client.policy.get(),
  client.policy.get('wallet_contract'),
]);

const encAgent = await client.policy.encrypt({ wallet_id: walletId, rules: agentRules, approval });
const encContract = await client.policy.encrypt({ wallet_id: walletId, policy_of: 'wallet_contract', rules: contractRules, approval });
// encAgent.wallet_pubkey === agentKey; encContract.wallet_pubkey === contract_policy_pubkey
await verifyPolicyStatement(encAgent, { walletPubkey: agentKey, encryptedData: encAgent.encrypted_base64, keystoreDaoId, rpcUrl });
await verifyPolicyStatement(encContract, { walletPubkey: contract_policy_pubkey, encryptedData: encContract.encrypted_base64, keystoreDaoId, rpcUrl });

const sigAgent = await client.policy.sign(encAgent.encrypted_base64, 'controller.near');
const sigContract = await client.policy.sign(encContract.encrypted_base64, 'controller.near', { policyOf: 'wallet_contract' });
// Then one transaction from controller.near to outlayer.near with two
// store_wallet_policy function-call actions, built as in "Setting a policy".
```

## Reading the current policy

```ts
const { rules, approval, frozen, policy_frozen, contract_frozen, usage } = await client.policy.get();

// `usage` shows current accumulated spending against velocity limits:
// { daily: { '*': '45000000000000000000000000' } } means 45 NEAR spent today
```

Useful for showing the user how close they are to their limits.

## Updating a policy

Same flow as setting — `store_wallet_policy` overwrites the existing entry, as long as the call comes from the original `owner` (the first account that set the policy).

Under `approval.locked` the change waits for the approvers: `policy.sign` answers `pending_approval`, and once they have voted the signature is on `requests.get(request_id)`. File it within a day of the approval's end: the signature carries `valid_until`, and the contract refuses it after (`this policy signature expired at T`). A lock that names the account storing the policy among its approvers is refused; only that exact account is checked, so name approvers whose keys the controller's key does not reach.

`delete_wallet_policy` is refused under a lock. It refunds the deposit held and keeps the policy's version record, charged with the first write and never refunded, so a policy stored again under the key continues the versions (view `get_wallet_policy_version`).

## Freezing a wallet (emergency stop)

`freeze_wallet` is a direct on-chain call by the controller. **No API key needed** — even if the API key is compromised, the controller can freeze the wallet by signing a NEAR transaction.

**Each policy has its own freeze**: `freeze_wallet` freezes the entry it names. For an agent with a wallet contract, the wallet contract's entry (`contract_policy_pubkey`) stops what leaves the wallet contract; the agent's entry (`ed25519:<hex of the NEAR address>`) stops the working account. Freezing one leaves the other running. The site's freeze on Wallets (`https://app.outlayer.ai/wallet/manage`) freezes both in one transaction; from your own code, send one `freeze_wallet` action per key in one transaction. If the agent's key may have leaked, the wallet contract's entry is the one that stops moves made with that key. The same holds for a lock: each policy is locked or unlocked on its own; the site sets both together.

```ts
import { transactions } from 'near-api-js';

// Both keys, read before you need them: the agent's is its NEAR address;
// the wallet contract's policy key is `contract_policy_pubkey` of
// client.getWalletContract(), or of the wallet in the owner's wallet list.
const agentKey = `ed25519:${nearAddress}`;
const contractPolicyKey = contract_policy_pubkey;

// From the controller's NEAR account: one transaction, one action per entry.
// A wallet with no wallet contract has the agent's entry alone.
await account.signAndSendTransaction({
  receiverId: 'outlayer.near',
  actions: [
    transactions.functionCall('freeze_wallet', { wallet_pubkey: agentKey }, 30_000_000_000_000n, 0n),
    transactions.functionCall('freeze_wallet', { wallet_pubkey: contractPolicyKey }, 30_000_000_000_000n, 0n),
  ],
});
```

On the next operation, the keystore reads fresh policy from chain, sees `frozen: true`, and rejects. A freeze also moves that policy's version on, so a write of that policy signed before it is refused on chain (`policy version is N`): sign it again. Unfreezing is the inverse (`unfreeze_wallet`, one action per key), except while the policy is locked (`approval.locked`): then the contract refuses it for that entry, and its freeze is lifted by a write of that policy signed with `unfreeze` and its `policyOf` — `sign-policy` with `"unfreeze": true`, which that policy's approvers vote on with the rest of the change, and `store_wallet_policy` with the `unfreeze` the answer carries. The lock stays. A lock guards against the controller's own key, so that key does not lift a freeze under it. Two locked policies, both frozen, take two such writes:

```ts
const heldAgent = await client.policy.sign(encAgent.encrypted_base64, 'controller.near', { unfreeze: true });
const heldContract = await client.policy.sign(encContract.encrypted_base64, 'controller.near', { unfreeze: true, policyOf: 'wallet_contract' });
```

### A freeze in the policy

The policy carries a freeze of its own: `frozen: true` in `client.policy.encrypt({ … })`.
While it holds the wallet starts no operation, whatever the contract's flag says. It changes only
by a policy write, so on a locked policy (`approval.locked`) setting it and lifting it both
wait for the approvers' quorum. `policy.get()` answers `frozen` (either freeze),
`policy_frozen` (the policy's own) and `contract_frozen` (the contract's); send
`policy_frozen` back as `frozen` when you rewrite a policy and mean to keep it. The answer
is the API's copy: before a rewrite that must keep a freeze, take `encrypted_data` from your
own `get_wallet_policy` view call, open it with `client.policy.open(encryptedData)` and pass
the answer to `verifyPolicyStatement`; its text is the policy in force.

## Multisig (approval workflows)

To require human approval once the day's payments pass an amount:

```ts
await client.policy.encrypt({
  wallet_id: walletId,
  rules: { limits: { daily: { 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': '5000000000' } } }, // never more than 5,000 USDC a day
  approval: {
    threshold: { required: 2 },
    approvers: [
      { id: 'alice.near', role: 'admin' },
      { id: 'bob.near',   role: 'signer' },
      { id: 'carol.near', role: 'signer' },
    ],
    auto_up_to: { daily: { 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': '1000000000' } }, // 1,000 USDC a day unattended
  },
});
```

Withdrawals run unattended until the day's total reaches 1,000 USDC; each one past that queues for two approvals, and nothing past 5,000 USDC a day is signed. Without `auto_up_to`, every operation that moves funds queues. See [approvals.md](approvals.md) for the approve/reject flow.

## Common patterns

### Trading-bot wallet

```ts
rules: {
  limits: {
    per_transaction: { '*': '5000000000000000000000000' },
    daily: { '*': '50000000000000000000000000' },
  },
  addresses: { mode: 'whitelist', list: ['intents.near', 'wrap.near'] },
  transaction_types: ['call', 'swap'],
}
```

Bot can only interact with intents.near and wrap.near; can't transfer to arbitrary addresses; daily ceiling caps blast radius.

### Treasury wallet with human gate

```ts
rules: {
  rate_limit: { max_per_hour: 10 },
  addresses: { mode: 'whitelist', list: ['approved-vendor-1.near', 'approved-vendor-2.near'] },
},
approval: {
  threshold: { required: 2 },
  approvers: [admin1, admin2, admin3],
  auto_up_to: { daily: { 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': '5000000000' } }, // 5,000 USDC a day
}
```

Payouts to the two vendors go through until the day's total reaches 5,000 USDC; each one past that waits for 2 of the 3 admins.

### Time-restricted (business hours only)

```ts
rules: {
  time_restrictions: {
    timezone: 'UTC',
    allowed_hours: [14, 22],       // 14:00 up to 22:00 UTC — nine to five in New York in winter
    allowed_days: [1, 2, 3, 4, 5], // Mon–Fri
  },
}
```

Wallet refuses every operation outside those hours. The hours are UTC and do not follow daylight saving; a list of more than two hours, or another time zone, is unreadable and refuses everything.
