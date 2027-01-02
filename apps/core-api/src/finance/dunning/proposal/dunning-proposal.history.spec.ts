import { describe, expect, it } from 'vitest';
import { awaitsEarlierNotice } from './dunning-proposal.history.js';
import { proposedLevel } from './dunning-proposal.rules.js';

const position = (sent: boolean, deadline = '2026-03-10') => ({
  level: 1,
  holds_b2b_flat_fee: false,
  notice: {
    sent_at: sent ? new Date('2026-03-01T10:00:00.000Z') : null,
    snapshot: { new_deadline: deadline },
  },
});

describe('awaitsEarlierNotice', () => {
  it('lets an invoice without earlier notice through', () => {
    expect(awaitsEarlierNotice([], '2026-03-11')).toBe(false);
  });

  it('holds back while a notice is not sent, however old', () => {
    expect(awaitsEarlierNotice([position(false)], '2027-01-01')).toBe(true);
  });

  it.each([
    ['2026-03-09', true],
    ['2026-03-10', true],
    ['2026-03-11', false],
  ])('sent notice with deadline 2026-03-10 on %s -> %s', (today, waits) => {
    expect(awaitsEarlierNotice([position(true)], today)).toBe(waits);
  });
});

describe('proposedLevel after a notice (AUT-1083)', () => {
  const levels = [0, 1, 2, 3].map((level) => ({
    level,
    days_after_due: 7 + level * 14,
  })) as unknown as Parameters<typeof proposedLevel>[0];

  it.each([
    ['never noticed: level 1, however overdue', 60, 0, false, 1],
    ['never noticed, only the reminder reached', 10, 0, false, 0],
    ['after level 1: only level 2', 60, 1, true, 2],
    ['after the reminder (level 0): level 1', 60, 0, true, 1],
    ['next level not reached yet: none', 25, 1, true, undefined],
    ['last level noticed: none', 90, 3, true, undefined],
  ])('%s', (_name, overdue, current, noticed, expected) => {
    expect(proposedLevel(levels, overdue, current, noticed)?.level).toBe(
      expected,
    );
  });
});
