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
});
