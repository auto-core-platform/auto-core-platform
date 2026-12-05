import { viennaDate, viennaDateTime } from './ui-audit-dates.js';

describe('ui-audit-dates', () => {
  // 2026-12-05 23:30 UTC is already 2026-12-06 in Vienna (UTC+1 in winter).
  const lateEvening = new Date('2026-12-05T23:30:00.000Z');
  // 2026-07-01 10:00 UTC, Vienna is UTC+2 in summer.
  const summer = new Date('2026-07-01T10:00:00.000Z');

  it('returns the Vienna calendar day relative to now as YYYY-MM-DD', () => {
    expect(viennaDate(0, lateEvening)).toBe('2026-12-06');
    expect(viennaDate(-1, lateEvening)).toBe('2026-12-05');
    expect(viennaDate(30, lateEvening)).toBe('2027-01-05');
  });

  it('returns the UTC instant of a Vienna wall-clock time, honouring DST', () => {
    expect(viennaDateTime(0, 8, 0, lateEvening).toISOString()).toBe(
      '2026-12-06T07:00:00.000Z',
    );
    expect(viennaDateTime(1, 14, 30, summer).toISOString()).toBe(
      '2026-07-02T12:30:00.000Z',
    );
  });
});
