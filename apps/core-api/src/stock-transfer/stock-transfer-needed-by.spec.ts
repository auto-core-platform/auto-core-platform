import { describe, expect, it } from 'vitest';
import { assertNeededByNotPast } from './stock-transfer-needed-by.js';

describe('assertNeededByNotPast (AUT-2687)', () => {
  // 2026-06-10 23:30 UTC is already 2026-06-11 in Vienna (UTC+2).
  const now = new Date('2026-06-10T23:30:00.000Z');
  const inPast = expect.objectContaining({
    response: expect.objectContaining({
      code: 'STOCK_TRANSFER_NEEDED_BY_IN_PAST',
    }),
  });

  it('does nothing without a date', () => {
    expect(() =>
      assertNeededByNotPast(undefined, 'Europe/Vienna', now),
    ).not.toThrow();
  });

  it.each([
    ['2026-06-11', 'Europe/Vienna', false],
    ['2026-06-10', 'Europe/Vienna', true],
    ['2026-06-10', 'UTC', false],
    ['2026-06-09', 'UTC', true],
    ['2026-06-10', undefined, true],
    ['2026-06-11', undefined, false],
  ])('%s in zone %s is past: %s', (neededBy, zone, past) => {
    const run = () => assertNeededByNotPast(neededBy, zone, now);
    if (past) {
      expect(run).toThrow(inPast);
    } else {
      expect(run).not.toThrow();
    }
  });
});
