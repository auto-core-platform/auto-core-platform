import { assertNeededByNotPast } from './stock-transfer-needed-by.js';

describe('assertNeededByNotPast (AUT-2687)', () => {
  // 2026-06-10 23:30 UTC is already 2026-06-11 in Vienna (UTC+2).
  const now = new Date('2026-06-10T23:30:00.000Z');

  it('does nothing without a date', () => {
    expect(() =>
      assertNeededByNotPast(undefined, 'Europe/Vienna', now),
    ).not.toThrow();
  });

  it('uses the calendar day of the site zone', () => {
    expect(() =>
      assertNeededByNotPast('2026-06-11', 'Europe/Vienna', now),
    ).not.toThrow();
    expect(() =>
      assertNeededByNotPast('2026-06-10', 'Europe/Vienna', now),
    ).toThrow();
    expect(() => assertNeededByNotPast('2026-06-10', 'UTC', now)).not.toThrow();
  });

  it('falls back to Vienna without a zone', () => {
    expect(() => assertNeededByNotPast('2026-06-10', undefined, now)).toThrow();
  });
});
