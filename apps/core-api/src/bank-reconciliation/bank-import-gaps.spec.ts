import { describe, expect, it } from 'vitest';
import { findBookingGaps } from './bank-import-gaps.js';

describe('findBookingGaps', () => {
  it('returns no gap for contiguous or overlapping periods', () => {
    expect(
      findBookingGaps([
        { from: '2026-12-01', to: '2026-12-03' },
        { from: '2026-12-03', to: '2026-12-05' },
        { from: '2026-12-06', to: '2026-12-08' },
      ]),
    ).toEqual([]);
  });

  it('reports missing booking days between two periods', () => {
    expect(
      findBookingGaps([
        { from: '2026-12-08', to: '2026-12-10' },
        { from: '2026-12-01', to: '2026-12-03' },
      ]),
    ).toEqual([{ from: '2026-12-04', to: '2026-12-07' }]);
  });

  it('ignores a weekend-only hole (Friday to Monday)', () => {
    expect(
      findBookingGaps([
        { from: '2026-12-01', to: '2026-12-04' },
        { from: '2026-12-07', to: '2026-12-09' },
      ]),
    ).toEqual([]);
  });

  it('does not report a gap inside a longer covering period', () => {
    expect(
      findBookingGaps([
        { from: '2026-11-01', to: '2026-11-30' },
        { from: '2026-11-10', to: '2026-11-12' },
        { from: '2026-12-01', to: '2026-12-02' },
      ]),
    ).toEqual([]);
  });

  it('returns nothing without periods', () => {
    expect(findBookingGaps([])).toEqual([]);
  });

  it('ignores weekday bank holidays between complete daily statements', () => {
    // Fri 25.12.2026 and Fri 01.01.2027 are TARGET holidays, Sat/Sun follow.
    expect(
      findBookingGaps([
        { from: '2026-12-23', to: '2026-12-24' },
        { from: '2026-12-28', to: '2026-12-31' },
        { from: '2027-01-04', to: '2027-01-05' },
      ]),
    ).toEqual([]);
  });

  it('ignores Good Friday and Easter Monday', () => {
    expect(
      findBookingGaps([
        { from: '2026-04-01', to: '2026-04-02' },
        { from: '2026-04-07', to: '2026-04-08' },
      ]),
    ).toEqual([]);
  });

  it('still reports a missing banking day next to a holiday', () => {
    expect(
      findBookingGaps([
        { from: '2026-12-22', to: '2026-12-22' },
        { from: '2026-12-28', to: '2026-12-29' },
      ]),
    ).toEqual([{ from: '2026-12-23', to: '2026-12-27' }]);
  });
});
