import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { HrWorkScheduleSeeder } from './hr-work-schedule-seeder.service.js';
import { createSchedule } from './hr-work-schedule.spec.support.js';

type SeededDay = {
  weekday: number;
  is_working: boolean;
  start_time: string | null;
  end_time: string | null;
  break_minutes: number;
};

function workedMinutes(day: SeededDay): number {
  if (!day.is_working || !day.start_time || !day.end_time) return 0;
  const toMinutes = (value: string) => {
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  };
  return (
    toMinutes(day.end_time) - toMinutes(day.start_time) - day.break_minutes
  );
}

describe('HrWorkScheduleSeeder', () => {
  let transaction: {
    employeeWorkSchedule: { create: Mock };
  };
  const siteContext = {
    tryGetSite: vi.fn(),
    listAuthorizedSiteIds: vi.fn(),
  };
  let seeder: HrWorkScheduleSeeder;

  beforeEach(() => {
    vi.clearAllMocks();
    transaction = {
      employeeWorkSchedule: {
        create: vi.fn().mockResolvedValue(createSchedule()),
      },
    };
    siteContext.tryGetSite.mockResolvedValue({ id: 'site-b' });
    siteContext.listAuthorizedSiteIds.mockResolvedValue(['site-b']);
    seeder = new HrWorkScheduleSeeder(siteContext as never);
  });

  const seed = (siteId?: string) =>
    seeder.seedInitialSchedule(
      transaction as never,
      'tenant-1',
      'employee-1',
      new Date('2026-01-01T00:00:00.000Z'),
      siteId,
    );

  it('seeds the standard full-time model (38.5 h, breaks above 6 h) instead of the opening hours', async () => {
    await seed();

    const data = transaction.employeeWorkSchedule.create.mock.calls[0][0].data;
    const days = data.days.create as SeededDay[];
    expect(days).toHaveLength(7);
    expect(days.reduce((sum, day) => sum + workedMinutes(day), 0)).toBe(2310);
    expect(
      days.every(
        (day) =>
          !day.is_working ||
          workedMinutes(day) <= 360 ||
          day.break_minutes >= 30,
      ),
    ).toBe(true);
    expect(
      days.filter((day) => day.is_working).map((day) => day.weekday),
    ).toEqual([1, 2, 3, 4, 5]);
    expect(days.find((day) => day.weekday === 6)?.is_working).toBe(false);
  });

  it("pre-assigns the caller's active site, not the tenant's first site", async () => {
    await seed();

    expect(transaction.employeeWorkSchedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          employee_id: 'employee-1',
          site_id: 'site-b',
          effective_from: new Date('2026-01-01T00:00:00.000Z'),
        }),
      }),
    );
  });

  it('falls back to the first authorized site when there is no active site', async () => {
    siteContext.tryGetSite.mockResolvedValue(null);
    siteContext.listAuthorizedSiteIds.mockResolvedValue(['site-c', 'site-b']);

    await seed();

    const data = transaction.employeeWorkSchedule.create.mock.calls[0][0].data;
    expect(data.site_id).toBe('site-b');
    expect(siteContext.listAuthorizedSiteIds).toHaveBeenCalledWith(transaction);
  });

  it('leaves the site empty when the caller has no site', async () => {
    siteContext.tryGetSite.mockResolvedValue(null);
    siteContext.listAuthorizedSiteIds.mockResolvedValue([]);

    await seed();

    const data = transaction.employeeWorkSchedule.create.mock.calls[0][0].data;
    expect(data.site_id).toBeNull();
  });

  const lockedRows = (rows: Array<{ id: string; is_active: boolean }>) => {
    const query = vi.fn().mockResolvedValue(rows);
    Object.assign(transaction, { $queryRaw: query });
    return query;
  };

  it('seeds the chosen site instead of the active one', async () => {
    siteContext.listAuthorizedSiteIds.mockResolvedValue([
      'site-b',
      'site-graz',
    ]);
    const query = lockedRows([{ id: 'site-graz', is_active: true }]);

    await seed('site-graz');

    const data = transaction.employeeWorkSchedule.create.mock.calls[0][0].data;
    expect(data.site_id).toBe('site-graz');
    // Locked within the caller's tenant only.
    expect(query.mock.calls[0]).toContain('tenant-1');
  });

  it('rejects a chosen site the caller is no member of', async () => {
    await expect(seed('site-foreign')).rejects.toMatchObject({ status: 422 });
    expect(transaction.employeeWorkSchedule.create).not.toHaveBeenCalled();
  });

  it('rejects a chosen site that is inactive', async () => {
    lockedRows([{ id: 'site-b', is_active: false }]);

    await expect(seed('site-b')).rejects.toMatchObject({ status: 422 });
    expect(transaction.employeeWorkSchedule.create).not.toHaveBeenCalled();
  });
});
