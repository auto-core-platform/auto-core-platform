import { describe, expect, it } from 'vitest';
import { provenConsentsSince } from './customer-advertising-block.proof.js';

describe('provenConsentsSince (AUT-4333)', () => {
  const since = new Date();
  const later = (ms: number) => new Date(since.getTime() + ms);
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'c1',
    controller_legal_entity_id: 'le1',
    purpose: 'NEWSLETTER' as const,
    channel: 'EMAIL' as const,
    status: 'GRANTED' as const,
    sequence: 1,
    basis: 'CONSENT' as const,
    text_version: 'v1',
    text_snapshot: 'wording',
    recorded_at: later(1000),
    occurred_at: later(1000),
    ...over,
  });
  const ids = (rows: ReturnType<typeof row>[]) =>
    provenConsentsSince(rows, since).map((proof) => proof.id);

  it('accepts a proven marketing grant recorded after the block', () => {
    expect(ids([row()])).toEqual(['c1']);
  });

  it.each([
    ['recorded before the block', { recorded_at: later(-1000) }],
    ['signed on paper days before it', { occurred_at: later(-172_800_000) }],
    ['without wording', { text_snapshot: '' }],
    ['not for marketing', { purpose: 'ORDER_COMMUNICATION' }],
    ['a soft opt-in', { status: 'SOFT_OPT_IN' }],
  ])('rejects a grant %s', (_label, over) => {
    expect(ids([row(over)])).toEqual([]);
  });

  it('rejects a grant that was revoked afterwards', () => {
    expect(
      ids([row(), row({ id: 'c2', sequence: 2, status: 'REVOKED' })]),
    ).toEqual([]);
  });

  it('lists the newest proof first', () => {
    expect(
      ids([row(), row({ id: 'c2', channel: 'SMS', recorded_at: later(2000) })]),
    ).toEqual(['c2', 'c1']);
  });
});
