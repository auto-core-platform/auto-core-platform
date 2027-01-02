import { describe, expect, it } from 'vitest';
import { dashboardRevenuePeriods } from './dashboard-revenue.period.js';

describe('dashboardRevenuePeriods', () => {
  it('compares with the same days of the previous month', () => {
    expect(dashboardRevenuePeriods('2026-12-19')).toEqual({
      current: { from: '2026-12-01', to: '2026-12-19' },
      previous: { from: '2026-11-01', to: '2026-11-19' },
    });
  });

  it('clamps to the last day of a shorter previous month', () => {
    expect(dashboardRevenuePeriods('2026-03-31').previous).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });

  it('crosses the year boundary in January', () => {
    expect(dashboardRevenuePeriods('2027-01-01')).toEqual({
      current: { from: '2027-01-01', to: '2027-01-01' },
      previous: { from: '2026-12-01', to: '2026-12-01' },
    });
  });
});
