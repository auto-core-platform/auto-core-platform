import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveWorkshopDayWindow } from './workshop-order-day-filter.js';

describe('resolveWorkshopDayWindow (AUT-2872)', () => {
  // 19 Dec 2026, 20:00 in Vienna; already 20 Dec, 08:00 in Tongatapu (UTC+13).
  const NOW = new Date('2026-12-19T19:00:00.000Z');

  beforeEach(() => vi.useFakeTimers({ now: NOW }));
  afterEach(() => vi.useRealTimers());

  const resolve = (timezone: string, workshopDay: string | undefined) =>
    resolveWorkshopDayWindow(
      { site: { findMany: vi.fn().mockResolvedValue([{ timezone }]) } },
      'tenant-1',
      'site-1',
      workshopDay,
    );

  it.each([
    [
      'Pacific/Tongatapu',
      '2026-12-19T11:00:00.000Z',
      '2026-12-20T11:00:00.000Z',
    ],
    ['Europe/Vienna', '2026-12-18T23:00:00.000Z', '2026-12-19T23:00:00.000Z'],
  ])(
    'WHEN the day is "today" THEN it is the current date of the site (%s)',
    async (timezone, gte, lt) => {
      await expect(resolve(timezone, 'today')).resolves.toEqual({
        gte: new Date(gte),
        lt: new Date(lt),
      });
    },
  );

  it('WHEN a date is given THEN that date is used, and without the filter there is no window', async () => {
    await expect(
      resolve('Pacific/Tongatapu', '2026-12-19'),
    ).resolves.toMatchObject({ gte: new Date('2026-12-18T11:00:00.000Z') });
    await expect(resolve('Europe/Vienna', undefined)).resolves.toBeUndefined();
  });
});
