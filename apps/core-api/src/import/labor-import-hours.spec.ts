import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  hoursToAw,
  loadAwMinutesByBrand,
  unlikelyHoursWarnings,
} from './labor-import-hours.js';

describe('labor import hours', () => {
  it('converts decimal hours to AW units, half-up to 2 decimals', () => {
    expect(hoursToAw(1, 6)).toBe(10);
    expect(hoursToAw(1, 5)).toBe(12);
    expect(hoursToAw(1, 7)).toBe(8.57);
  });

  it.each([0, 0.04, 20.01])('warns about %o hours', (hours) => {
    expect(unlikelyHoursWarnings(hours)).toEqual([
      expect.objectContaining({
        code: 'LABOR_TIME_UNLIKELY',
        field: 'standard_aw',
      }),
    ]);
  });

  it.each([0.05, 1, 20])('accepts %o hours', (hours) => {
    expect(unlikelyHoursWarnings(hours)).toEqual([]);
  });

  it('prefers the concern minutes of a brand over the tenant value', async () => {
    const prisma = {
      catalogProviderSettings: {
        findFirst: vi.fn().mockResolvedValue({ aw_minutes: 10 }),
      },
      catalogOemConcernMake: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ brand_id: 7, concern: { aw_minutes: 5 } }]),
      },
    };
    const minutesFor = await loadAwMinutesByBrand(
      prisma as unknown as PrismaService,
      'tenant-a',
    );
    expect([minutesFor(7), minutesFor(8), minutesFor(null)]).toEqual([
      5, 10, 10,
    ]);
  });
});
