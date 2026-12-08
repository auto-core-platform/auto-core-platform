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
    employeeWorkSchedule: { create: jest.Mock };
    site: { findFirst: jest.Mock };
  };
  let seeder: HrWorkScheduleSeeder;

  beforeEach(() => {
    jest.clearAllMocks();
    transaction = {
      employeeWorkSchedule: {
        create: jest.fn().mockResolvedValue(createSchedule()),
      },
      site: { findFirst: jest.fn().mockResolvedValue({ id: 'site-1' }) },
    };
    seeder = new HrWorkScheduleSeeder();
  });

  const seed = () =>
    seeder.seedInitialSchedule(
      transaction as never,
      'tenant-1',
      'employee-1',
      new Date('2026-01-01T00:00:00.000Z'),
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

  it('pre-assigns the first active site of the tenant, scoped by tenant_id', async () => {
    await seed();

    expect(transaction.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', is_active: true },
      }),
    );
    expect(transaction.employeeWorkSchedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          employee_id: 'employee-1',
          site_id: 'site-1',
          effective_from: new Date('2026-01-01T00:00:00.000Z'),
        }),
      }),
    );
  });

  it('leaves the site empty when the tenant has no active site', async () => {
    transaction.site.findFirst.mockResolvedValue(null);

    await seed();

    const data = transaction.employeeWorkSchedule.create.mock.calls[0][0].data;
    expect(data.site_id).toBeNull();
  });
});
