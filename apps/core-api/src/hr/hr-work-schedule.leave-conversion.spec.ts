import {
  convertLeaveMinutes,
  HrWorkScheduleLeaveConversion,
  weeklyScheduleMinutes,
} from './hr-work-schedule.leave-conversion.js';

function week(workdays: number, start: string, end: string, brk = 0) {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_working: weekday <= workdays,
    start_time: weekday <= workdays ? start : null,
    end_time: weekday <= workdays ? end : null,
    break_minutes: weekday <= workdays ? brk : 0,
  }));
}

const FULL = week(5, '07:00', '16:30', 60); // 5 x 510 min
const HALF = week(5, '08:00', '12:00'); // 5 x 240 min
const THREE_DAYS = week(3, '07:00', '16:30', 60);

function convert(
  from: ReturnType<typeof week>,
  to: ReturnType<typeof week>,
  overrides: Partial<Parameters<typeof convertLeaveMinutes>[0]> = {},
) {
  return convertLeaveMinutes({
    allowanceMinutes: 12000,
    carryoverMinutes: 0,
    bookedMinutes: 0,
    hiredOn: null,
    year: 2026,
    weeklyBefore: weeklyScheduleMinutes(from),
    weeklyAfter: weeklyScheduleMinutes(to),
    ...overrides,
  });
}

describe('convertLeaveMinutes', () => {
  it('keeps the remaining days when 5 x 8.5 h becomes 5 x 4 h', () => {
    const result = convert(FULL, HALF);
    expect(result.remainingBeforeMinutes / 510).toBeCloseTo(23.53, 2);
    expect(result.remainingAfterMinutes / 240).toBeCloseTo(23.53, 1);
    expect(result.newAllowanceMinutes).toBe(result.remainingAfterMinutes);
  });

  it('shrinks the days proportionally for fewer workdays per week', () => {
    const result = convert(FULL, THREE_DAYS);
    expect(result.remainingAfterMinutes / 510).toBeCloseTo(
      (result.remainingBeforeMinutes / 510) * 0.6,
      1,
    );
  });

  it('grows the minutes back when returning to full time', () => {
    const result = convert(HALF, FULL, { allowanceMinutes: 5647 });
    expect(result.remainingAfterMinutes / 510).toBeCloseTo(5647 / 240, 1);
  });

  it('leaves booked leave untouched and converts only the rest', () => {
    const result = convert(FULL, HALF, { bookedMinutes: 5100 });
    expect(result.remainingBeforeMinutes).toBe(6900);
    expect(result.remainingAfterMinutes).toBe(Math.round(6900 * (1200 / 2550)));
    expect(result.newAllowanceMinutes + result.newCarryoverMinutes - 5100).toBe(
      result.remainingAfterMinutes,
    );
  });

  it('scales carryover with the weekly minutes', () => {
    const result = convert(FULL, HALF, { carryoverMinutes: 2550 });
    expect(result.newCarryoverMinutes).toBe(1200);
  });

  it('inverts the hire-year proration when storing the allowance', () => {
    const result = convert(FULL, HALF, {
      hiredOn: new Date('2026-07-01T00:00:00.000Z'),
    });
    expect(Math.round((result.newAllowanceMinutes * 6) / 12)).toBe(
      result.remainingAfterMinutes,
    );
  });
});

describe('HrWorkScheduleLeaveConversion', () => {
  function build(prismaOverrides: Record<string, unknown> = {}) {
    const prisma = {
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      employeeWorkSchedule: {
        findFirst: jest.fn().mockResolvedValue({ days: FULL }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          annual_leave_minutes: 12000,
          hired_on: null,
        }),
      },
      employeeLeaveBalance: {
        findFirst: jest.fn().mockResolvedValue({
          allowance_minutes: 12000,
          carryover_minutes: 0,
        }),
        upsert: jest.fn(),
      },
      leaveRequest: {
        aggregate: jest
          .fn()
          .mockResolvedValue({ _sum: { minutes_charged: 0 } }),
      },
      ...prismaOverrides,
    };
    return {
      prisma,
      service: new HrWorkScheduleLeaveConversion(prisma as never),
    };
  }

  const toRows = (days: ReturnType<typeof week>) => days;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-15T10:00:00.000Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('previews before and after and scopes every query to the tenant', async () => {
    const { prisma, service } = build();
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      toRows(HALF),
    );

    expect(result.applies).toBe(true);
    expect(result.remainingBeforeMinutes).toBe(12000);
    expect(result.averageBeforeMinutes).toBe(510);
    expect(result.averageAfterMinutes).toBe(240);
    expect(result.remainingAfterMinutes / 240).toBeCloseTo(23.53, 1);
    for (const model of [
      prisma.site,
      prisma.employeeWorkSchedule,
      prisma.employee,
      prisma.employeeLeaveBalance,
      prisma.leaveRequest,
    ]) {
      const call = Object.values(model)[0] as jest.Mock;
      expect(call.mock.calls[0][0].where.tenant_id).toBe('tenant-1');
    }
  });

  it('does not convert a version that starts in the future', async () => {
    const { service } = build();
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      new Date('2026-09-01T00:00:00.000Z'),
      toRows(HALF),
    );
    expect(result.applies).toBe(false);
    expect(result.remainingAfterMinutes).toBe(result.remainingBeforeMinutes);
  });

  it('writes the converted balance when the version is in effect', async () => {
    const { prisma, service } = build();
    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      toRows(HALF),
    );
    const call = prisma.employeeLeaveBalance.upsert.mock.calls[0][0];
    expect(call.where.tenant_id_employee_id_year.tenant_id).toBe('tenant-1');
    expect(call.update.allowance_minutes).toBe(
      Math.round(12000 * (1200 / 2550)),
    );
  });

  it('writes nothing for a future version or without a previous version', async () => {
    const future = build();
    await future.service.applyOnCreate(
      future.prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-09-01T00:00:00.000Z'),
      toRows(HALF),
    );
    expect(future.prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();

    const first = build({
      employeeWorkSchedule: { findFirst: jest.fn().mockResolvedValue(null) },
    });
    await first.service.applyOnCreate(
      first.prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      toRows(HALF),
    );
    expect(first.prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
  });
});
