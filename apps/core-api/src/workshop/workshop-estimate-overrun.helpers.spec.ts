import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  computeWorkshopEstimateOverrun,
  DEFAULT_OVERRUN_THRESHOLD_PCT,
} from './workshop-estimate-overrun.helpers.js';

const approved = {
  total_gross: '100.00',
  lines: [{ source_line_id: 'line-1' }, { source_line_id: 'line-2' }],
};

describe('workshop estimate overrun warning', () => {
  it('stays silent until a version has been approved', () => {
    expect(
      computeWorkshopEstimateOverrun({
        approved: null,
        currentTotalGross: '999.00',
        currentLines: [{ source_line_id: 'line-9' }],
        thresholdPct: 15,
      }),
    ).toBeNull();
  });

  it('stays silent while the total is below the threshold and no lines are new', () => {
    expect(
      computeWorkshopEstimateOverrun({
        approved,
        currentTotalGross: '114.99',
        currentLines: [
          { source_line_id: 'line-1' },
          { source_line_id: 'line-2' },
        ],
        thresholdPct: 15,
      }),
    ).toBeNull();
  });

  it('warns when the gross total exceeds approved × (1 + threshold)', () => {
    const warning = computeWorkshopEstimateOverrun({
      approved,
      currentTotalGross: '115.01',
      currentLines: [
        { source_line_id: 'line-1' },
        { source_line_id: 'line-2' },
      ],
      thresholdPct: new Prisma.Decimal(15),
    });

    expect(warning).toEqual({
      total_over_threshold: true,
      new_work_lines: false,
      approved_total_gross: '100.00',
      current_total_gross: '115.01',
      threshold_pct: '15.00',
      new_line_count: 0,
    });
  });

  it('warns from exactly the threshold (AUT-3871)', () => {
    expect(
      computeWorkshopEstimateOverrun({
        approved,
        currentTotalGross: '110.00',
        currentLines: [
          { source_line_id: 'line-1' },
          { source_line_id: 'line-2' },
        ],
        thresholdPct: DEFAULT_OVERRUN_THRESHOLD_PCT,
      }),
    ).toMatchObject({ total_over_threshold: true, threshold_pct: '10.00' });
  });

  it('does not count an unchanged total as over at a threshold of 0', () => {
    expect(
      computeWorkshopEstimateOverrun({
        approved,
        currentTotalGross: '100.00',
        currentLines: [
          { source_line_id: 'line-1' },
          { source_line_id: 'line-2' },
        ],
        thresholdPct: 0,
      }),
    ).toBeNull();
  });

  it('warns about new work lines even when the total stays flat', () => {
    const warning = computeWorkshopEstimateOverrun({
      approved,
      currentTotalGross: '100.00',
      currentLines: [
        { source_line_id: 'line-1' },
        { source_line_id: 'line-2' },
        { source_line_id: 'line-3' },
      ],
      thresholdPct: 15,
    });

    expect(warning).toMatchObject({
      total_over_threshold: false,
      new_work_lines: true,
      new_line_count: 1,
    });
  });
});
