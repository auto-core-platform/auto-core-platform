import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { buildTyreSetUpdateData } from './tyre-set-update.js';

const settings = {
  summer_swap_month: 3,
  summer_swap_day: 1,
  winter_swap_month: 10,
  winter_swap_day: 1,
};
const stored = new Date('2027-10-01');
const existing = { season: 'WINTER' as const, planned_swap_on: stored };
const now = new Date('2027-01-15');

describe('buildTyreSetUpdateData', () => {
  it('leaves absent fields alone and keeps the stored date', () => {
    const data = buildTyreSetUpdateData({}, existing, settings, now);
    expect(data.label).toBeUndefined();
    expect(data.bin_label).toBeUndefined();
    expect(data.tread_depth_mm_json).toBeUndefined();
    expect(data.planned_swap_on).toBe(stored);
  });

  it('normalizes the Fach and clears the tread depth and date on null', () => {
    const data = buildTyreSetUpdateData(
      { binLabel: ' c-4 ', treadDepthMm: null, plannedSwapOn: null },
      existing,
      settings,
      now,
    );
    expect(data.bin_label).toBe('C-4');
    expect(data.tread_depth_mm_json).toBe(Prisma.JsonNull);
    expect(data.planned_swap_on).toBeNull();
  });

  it('derives the date for a new season', () => {
    const data = buildTyreSetUpdateData(
      { season: 'ALL_SEASON' },
      existing,
      settings,
      now,
    );
    expect(data.planned_swap_on).toBeNull();
  });
});
