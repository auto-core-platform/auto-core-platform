import { describe, expect, it } from 'vitest';
import {
  buildUnsubscribeIdempotencyKey,
  marketingPurposeNeedsUnsubscribe,
} from './customer-consent-unsubscribe.helpers.js';

describe('unsubscribe idempotency keys', () => {
  it('scopes idempotency to the superseded grant sequence', () => {
    expect(buildUnsubscribeIdempotencyKey('abc', 'NEWSLETTER', 2)).toBe(
      'unsubscribe:abc:NEWSLETTER:after-seq:2',
    );
    expect(buildUnsubscribeIdempotencyKey('abc', 'NEWSLETTER', 5)).not.toBe(
      buildUnsubscribeIdempotencyKey('abc', 'NEWSLETTER', 2),
    );
  });

  it('needs a new withdraw when latest event is a grant', () => {
    const events = [
      {
        purpose: 'NEWSLETTER' as const,
        channel: 'EMAIL' as const,
        status: 'REVOKED' as const,
        sequence: 1,
      },
      {
        purpose: 'NEWSLETTER' as const,
        channel: 'EMAIL' as const,
        status: 'GRANTED' as const,
        sequence: 2,
        basis: 'CONSENT' as const,
        text_version: 'v1',
        text_snapshot: 'text',
      },
    ];
    expect(
      marketingPurposeNeedsUnsubscribe(events, 'NEWSLETTER', 'EMAIL'),
    ).toEqual({ needed: true, supersededSequence: 2 });
  });

  it('does not need withdraw when already revoked', () => {
    const events = [
      {
        purpose: 'NEWSLETTER' as const,
        channel: 'EMAIL' as const,
        status: 'REVOKED' as const,
        sequence: 3,
      },
    ];
    expect(
      marketingPurposeNeedsUnsubscribe(events, 'NEWSLETTER', 'EMAIL').needed,
    ).toBe(false);
  });

  describe('token created at 2026-01-01 (AUT-2743)', () => {
    const tokenCreatedAt = new Date('2026-01-01T00:00:00Z');
    const before = new Date('2025-12-01T00:00:00Z');
    const after = new Date('2026-03-01T00:00:00Z');
    const event = (
      status: 'GRANTED' | 'REVOKED',
      sequence: number,
      recorded_at: Date,
    ) => ({
      purpose: 'NEWSLETTER' as const,
      channel: 'EMAIL' as const,
      status,
      sequence,
      recorded_at,
      basis: 'CONSENT' as const,
      text_version: 'v1',
      text_snapshot: 'text',
    });

    it.each([
      ['grant before the token', [event('GRANTED', 1, before)], true],
      [
        'grant before, second grant after (no revoke in between)',
        [event('GRANTED', 1, before), event('GRANTED', 2, after)],
        true,
      ],
      ['grant only after the token', [event('GRANTED', 1, after)], false],
      [
        'grant before, revoke after, re-grant after (real re-opt-in)',
        [
          event('GRANTED', 1, before),
          event('REVOKED', 2, after),
          event('GRANTED', 3, after),
        ],
        false,
      ],
      [
        'already revoked before the token',
        [event('GRANTED', 1, before), event('REVOKED', 2, before)],
        false,
      ],
    ])('%s', (_name, events, needed) => {
      expect(
        marketingPurposeNeedsUnsubscribe(
          events,
          'NEWSLETTER',
          'EMAIL',
          tokenCreatedAt,
        ).needed,
      ).toBe(needed);
    });
  });
});
