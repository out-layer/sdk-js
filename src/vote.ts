import type { ApprovalDetail } from './client.js';

/** How long an approval lives, and the clock margin the keystore allows past it. */
export const APPROVAL_WINDOW_SECS = 24 * 60 * 60;
export const VOTE_CLOCK_MARGIN_SECS = 300;

/** The pieces of an approval the vote's text is built from (`ApprovalDetail` carries them). */
export type VoteSubject = Pick<
  ApprovalDetail,
  'id' | 'wallet_pubkey' | 'request_hash' | 'valid_until' | 'expires_at'
>;

/**
 * The exact text an approver signs (NEP-413) for a vote on one approval:
 * `{vote}:{approval_id}:{wallet_pubkey}:{request_hash}:{valid_until}`.
 *
 * The keystore rebuilds this text from the approval it is handed and counts the
 * vote only until `valid_until` (unix seconds), so a vote cannot be used once its
 * approval has ended. `valid_until` comes from the API, so it is held here to
 * what an approval can be: after now, at most 24 hours (plus 5 minutes) ahead —
 * a vote for a later end could be held back and used later — and the same
 * second as the approval's `expires_at`. Throws otherwise, and when a piece is
 * missing: sign nothing then.
 *
 * For a `policy_update`, also check that its `op.version` is the one the
 * contract stores next (`get_wallet_policy` version plus one).
 */
export function approvalVoteText(
  vote: 'approve' | 'reject',
  approval: VoteSubject,
  nowSecs: number = Math.floor(Date.now() / 1000),
): string {
  if (!approval.id || !approval.request_hash) {
    throw new Error(
      'the approval names no id or request hash, which the vote is bound to: sign nothing',
    );
  }
  if (!approval.wallet_pubkey) {
    throw new Error('the approval names no wallet key, which the vote is bound to: sign nothing');
  }
  // The fields are joined with colons: each is held to its own form, so none can carry another's.
  if (
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(approval.id) ||
    !/^(ed25519:[0-9a-f]{64}|secp256k1:[0-9a-f]{66})$/.test(approval.wallet_pubkey) ||
    !/^[0-9a-f]{64}$/.test(approval.request_hash)
  ) {
    throw new Error(
      'the approval names an id, a wallet key or a request hash that is not in its form: sign nothing',
    );
  }
  const until: unknown = approval.valid_until;
  if (typeof until !== 'number' || !Number.isSafeInteger(until) || until <= 0) {
    throw new Error(
      'the approval names no end (valid_until), which the vote is bound to: sign nothing',
    );
  }
  if (until <= nowSecs) {
    throw new Error('the approval has ended: a vote on it counts for nothing');
  }
  if (until > nowSecs + APPROVAL_WINDOW_SECS + VOTE_CLOCK_MARGIN_SECS) {
    throw new Error(
      `the approval names an end (${new Date(until * 1000).toISOString()}) further ahead than an approval lives (24 hours): sign nothing`,
    );
  }
  const shown =
    typeof approval.expires_at === 'string' ? Date.parse(approval.expires_at) : Number.NaN;
  if (!Number.isFinite(shown) || Math.floor(shown / 1000) !== until) {
    throw new Error(
      `the approval shows an end (${String(approval.expires_at)}) other than the one the vote names (${new Date(until * 1000).toISOString()}): sign nothing`,
    );
  }
  return `${vote}:${approval.id}:${approval.wallet_pubkey}:${approval.request_hash}:${until}`;
}
