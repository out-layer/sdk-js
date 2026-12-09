import { describe, expect, it } from 'vitest';
import { type VoteSubject, approvalVoteText } from '../src/index.js';

const NOW = 1_800_000_000;
const END = NOW + 3_600;
const approval = (over: Partial<Record<keyof VoteSubject, unknown>> = {}): VoteSubject =>
  ({
    id: '11111111-2222-4333-8444-555555555555',
    wallet_pubkey: 'ed25519:abababababababababababababababababababababababababababababababab',
    request_hash: 'cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd',
    valid_until: END,
    expires_at: new Date(END * 1000 + 250).toISOString(),
    ...over,
  }) as VoteSubject;

describe('approvalVoteText', () => {
  it('builds the five-field text, the end last', () => {
    expect(approvalVoteText('approve', approval(), NOW)).toBe(
      `approve:11111111-2222-4333-8444-555555555555:ed25519:abababababababababababababababababababababababababababababababab:cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd:${END}`,
    );
    expect(approvalVoteText('reject', approval(), NOW)).toBe(
      `reject:11111111-2222-4333-8444-555555555555:ed25519:abababababababababababababababababababababababababababababababab:cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd:${END}`,
    );
  });

  it('refuses an approval without an end', () => {
    for (const valid_until of [undefined, null, '1800003600', 0, 1.5]) {
      expect(() => approvalVoteText('approve', approval({ valid_until }), NOW)).toThrow(/no end/);
    }
  });

  it('refuses an approval that has ended', () => {
    expect(() =>
      approvalVoteText(
        'approve',
        approval({ valid_until: NOW, expires_at: new Date(NOW * 1000).toISOString() }),
        NOW,
      ),
    ).toThrow(/ended/);
  });

  it('refuses an end further ahead than an approval lives', () => {
    const far = NOW + 86_400 + 301;
    expect(() =>
      approvalVoteText(
        'approve',
        approval({ valid_until: far, expires_at: new Date(far * 1000).toISOString() }),
        NOW,
      ),
    ).toThrow(/24 hours/);
    const edge = NOW + 86_400 + 300;
    expect(
      approvalVoteText(
        'approve',
        approval({ valid_until: edge, expires_at: new Date(edge * 1000).toISOString() }),
        NOW,
      ),
    ).toMatch(/:\d+$/);
  });

  it('refuses an end other than the approval shows', () => {
    expect(() =>
      approvalVoteText(
        'approve',
        approval({ expires_at: new Date((END + 1) * 1000).toISOString() }),
        NOW,
      ),
    ).toThrow(/other than/);
    expect(() => approvalVoteText('approve', approval({ expires_at: undefined }), NOW)).toThrow(
      /other than/,
    );
  });

  it('refuses a field that is not in its form', () => {
    for (const odd of [
      { id: 'a:b' },
      { wallet_pubkey: 'ed25519:w' },
      {
        wallet_pubkey: 'ed25519:abababababababababababababababababababababababababababababababab:x',
      },
      { request_hash: 'h' },
    ]) {
      expect(() => approvalVoteText('approve', approval(odd), NOW)).toThrow(/not in its form/);
    }
  });

  it('refuses an approval without its wallet key', () => {
    expect(() => approvalVoteText('approve', approval({ wallet_pubkey: '' }), NOW)).toThrow(
      /wallet key/,
    );
  });
});
