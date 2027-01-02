import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { BadRequestException } from '@nestjs/common';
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
    bookedBeforeMinutes: 0,
    bookedAfterMinutes: 0,
    hiredOn: null,
    year: 2026,
    country: 'AT',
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
    const result = convert(FULL, HALF, { bookedBeforeMinutes: 5100 });
    expect(result.remainingBeforeMinutes).toBe(6900);
    expect(result.remainingAfterMinutes).toBe(Math.round(6900 * (1200 / 2550)));
    expect(result.newAllowanceMinutes + result.newCarryoverMinutes - 5100).toBe(
      result.remainingAfterMinutes,
    );
  });

  it('rescales bookings after the switch so a cancel gives back the right days', () => {
    // 2550 min booked before the switch, one 5-day week (2550) after it.
    const result = convert(FULL, HALF, {
      bookedBeforeMinutes: 2550,
      bookedAfterMinutes: 2550,
    });
    const bookedAfterNew = Math.round(2550 * (1200 / 2550));
    expect(bookedAfterNew).toBe(1200);
    const remaining =
      result.newAllowanceMinutes +
      result.newCarryoverMinutes -
      2550 -
      bookedAfterNew;
    expect(remaining).toBe(result.remainingAfterMinutes);
    // Cancelling the rescaled booking returns 5 new days (1200 min), not 10.6.
    expect(bookedAfterNew / 240).toBe(5);
  });

  it('scales carryover with the weekly minutes', () => {
    const result = convert(FULL, HALF, { carryoverMinutes: 2550 });
    expect(result.newCarryoverMinutes).toBe(1200);
  });

  it('inverts the hire-year proration when storing the allowance', () => {
    const result = convert(FULL, HALF, {
      hiredOn: new Date('2026-07-01T00:00:00.000Z'),
      country: 'DE',
    });
    expect(Math.round((result.newAllowanceMinutes * 6) / 12)).toBe(
      result.remainingAfterMinutes,
    );
  });

  it('only scales the annual value when nothing is entitled this year (DE, December)', () => {
    const result = convert(FULL, HALF, {
      hiredOn: new Date('2026-12-02T00:00:00.000Z'),
      country: 'DE',
    });
    expect(result.newAllowanceMinutes).toBe(Math.round(12000 * (1200 / 2550)));
  });
});

describe('HrWorkScheduleLeaveConversion', () => {
  function build(prismaOverrides: Record<string, unknown> = {}) {
    const prisma = {
      site: {
        findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      employeeWorkSchedule: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi
          .fn()
          .mockImplementation(
            (args: { where: { effective_from: { gt?: Date } } }) =>
              Promise.resolve(
                args.where.effective_from.gt ? [] : [{ days: FULL }],
              ),
          ),
      },
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          annual_leave_minutes: 12000,
          hired_on: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      employeeLeaveCarryover: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      employeeLeaveForfeiture: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      employeeLeaveBalance: {
        findFirst: vi.fn().mockResolvedValue({
          allowance_minutes: 12000,
          carryover_minutes: 0,
        }),
        upsert: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      leaveRequest: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      ...prismaOverrides,
    };
    return {
      prisma,
      service: new HrWorkScheduleLeaveConversion(prisma as never),
    };
  }

  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date('2026-06-15T10:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('previews before and after and scopes every query to the tenant', async () => {
    const { prisma, service } = build();
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      HALF,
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
      const call = Object.values(model).find(
        (fn) => (fn as Mock).mock.calls.length > 0,
      ) as Mock;
      expect(call.mock.calls[0][0].where.tenant_id).toBe('tenant-1');
    }
  });

  it('blocks a future version that changes the weekly minutes', async () => {
    const { prisma, service } = build();
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      new Date('2026-09-01T00:00:00.000Z'),
      HALF,
    );
    expect(result.applies).toBe(false);
    expect(result.blocked).toBe(true);
    expect(result.remainingAfterMinutes).toBe(result.remainingBeforeMinutes);
    await expect(
      service.applyOnCreate(
        prisma as never,
        'tenant-1',
        'employee-1',
        new Date('2026-09-01T00:00:00.000Z'),
        HALF,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
  });

  it('allows a future version with the same weekly minutes without converting', async () => {
    const { prisma, service } = build();
    const effectiveFrom = new Date('2026-09-01T00:00:00.000Z');
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      effectiveFrom,
      FULL,
    );
    expect(result.blocked).toBe(false);
    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      effectiveFrom,
      FULL,
    );
    expect(prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
  });

  it('rescales bookings that end on or after the effective date, not earlier ones', async () => {
    const { prisma, service } = build();
    const current = [
      {
        id: 'before',
        minutes_charged: 2550,
        end_on: new Date('2026-05-15T00:00:00.000Z'),
      },
      {
        id: 'after',
        minutes_charged: 2550,
        end_on: new Date('2026-10-09T00:00:00.000Z'),
      },
    ];
    prisma.leaveRequest.findMany.mockImplementation(
      (args: { where: { start_on: { gte: Date } } }) =>
        Promise.resolve(
          args.where.start_on.gte.getUTCFullYear() === 2026 ? current : [],
        ),
    );
    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      HALF,
    );
    expect(prisma.leaveRequest.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.leaveRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'after', tenant_id: 'tenant-1' },
      data: { minutes_charged: 1200 },
    });
    const balance = prisma.employeeLeaveBalance.upsert.mock.calls[0][0].update;
    // remaining before: 12000 - 5100 = 6900 -> 3247; booked 2550 + 1200.
    expect(balance.allowance_minutes - 2550 - 1200).toBe(
      Math.round(6900 * (1200 / 2550)),
    );
  });

  it('writes the converted balance when the version is in effect', async () => {
    const { prisma, service } = build();
    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      HALF,
    );
    const call = prisma.employeeLeaveBalance.upsert.mock.calls[0][0];
    expect(call.where.tenant_id_employee_id_year.tenant_id).toBe('tenant-1');
    expect(call.update.allowance_minutes).toBe(
      Math.round(12000 * (1200 / 2550)),
    );
  });

  it('converts the employee default and every later year so 1 January keeps the days', async () => {
    const { prisma, service } = build();
    prisma.employeeLeaveBalance.findMany.mockResolvedValue([
      { id: 'next', allowance_minutes: 12000, carryover_minutes: 2550 },
    ]);
    // 10 days (5100 min) booked this summer, before the switch.
    prisma.leaveRequest.findMany.mockImplementation(
      (args: { where: { start_on: { gte: Date } } }) =>
        Promise.resolve(
          args.where.start_on.gte.getUTCFullYear() === 2027
            ? [{ id: 'next-booking', minutes_charged: 2550 }]
            : [
                {
                  id: 'summer',
                  minutes_charged: 5100,
                  end_on: new Date('2026-05-15T00:00:00.000Z'),
                },
              ],
        ),
    );
    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      HALF,
    );

    const factor = 1200 / 2550;
    const defaultMinutes = Math.round(12000 * factor);
    expect(prisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'employee-1', tenant_id: 'tenant-1' },
      data: { annual_leave_minutes: defaultMinutes },
    });
    // Next year starts from the default: 23.5 days again, not inflated by this year's bookings.
    expect(defaultMinutes / 240).toBeCloseTo(12000 / 510, 1);
    expect(prisma.employeeLeaveBalance.updateMany).toHaveBeenCalledWith({
      where: { id: 'next', tenant_id: 'tenant-1' },
      data: {
        allowance_minutes: Math.round(12000 * factor),
        carryover_minutes: 1200,
      },
    });
    expect(prisma.leaveRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'next-booking', tenant_id: 'tenant-1' },
      data: { minutes_charged: 1200 },
    });
    // 2027: 5647 min / 240 = 23.5 days, same as 12000 / 510 today.
    expect(Math.round(12000 * factor) / 240).toBeCloseTo(12000 / 510, 1);
  });

  it('refuses a version whose weekly minutes differ from a neighbour', async () => {
    const { prisma, service } = build();
    prisma.employeeWorkSchedule.findMany.mockImplementation(
      (args: { where: { effective_from: { gt?: Date } } }) =>
        Promise.resolve([{ days: args.where.effective_from.gt ? FULL : HALF }]),
    );
    await expect(
      service.assertWeekStable(prisma as never, {
        tenantId: 'tenant-1',
        employeeId: 'employee-1',
        effectiveFrom: new Date('2026-09-01T00:00:00.000Z'),
        days: HALF,
        checkPredecessor: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.assertWeekStable(prisma as never, {
        tenantId: 'tenant-1',
        employeeId: 'employee-1',
        effectiveFrom: new Date('2026-09-01T00:00:00.000Z'),
        days: FULL,
        checkPredecessor: false,
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses creating a version before a planned successor with other weekly minutes', async () => {
    const { prisma, service } = build({
      employeeWorkSchedule: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([{ days: FULL }]),
      },
    });
    await expect(
      service.applyOnCreate(
        prisma as never,
        'tenant-1',
        'employee-1',
        new Date('2026-06-01T00:00:00.000Z'),
        HALF,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
  });

  it('writes nothing without a previous version', async () => {
    const first = build({
      employeeWorkSchedule: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
    });
    await first.service.applyOnCreate(
      first.prisma as never,
      'tenant-1',
      'employee-1',
      new Date('2026-06-01T00:00:00.000Z'),
      HALF,
    );
    expect(first.prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
  });

  const NONE = week(0, '07:00', '16:30');
  const JUNE = new Date('2026-06-01T00:00:00.000Z');

  /** Earlier versions, newest first; no successors. */
  function buildAfter(earlier: ReturnType<typeof week>[]) {
    return build({
      employeeWorkSchedule: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi
          .fn()
          .mockImplementation(
            (args: { where: { effective_from: { gt?: Date } } }) =>
              Promise.resolve(
                args.where.effective_from.gt
                  ? []
                  : earlier.map((days) => ({ days })),
              ),
          ),
      },
    });
  }

  it.each([
    ['switching to a week without working time', [FULL], NONE],
    ['returning from it to the old week', [NONE, FULL], FULL],
  ])('keeps the days when %s', async (_name, earlier, next) => {
    const { prisma, service } = buildAfter(earlier);
    const result = await service.preview('tenant-1', 'employee-1', JUNE, next);
    expect(result.remainingAfterMinutes).toBe(12000);
    expect(result.blocked).toBe(false);
    expect(result.neighbourConflict).toBe(false);

    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      JUNE,
      next,
    );
    expect(prisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
    expect(prisma.employeeLeaveBalance.updateMany).not.toHaveBeenCalled();
    expect(prisma.leaveRequest.updateMany).not.toHaveBeenCalled();
    // Only the row lock touches the employee, never the yearly entitlement.
    expect(prisma.employee.updateMany).toHaveBeenCalledTimes(1);
  });

  it('converts exactly once from the last working week: full, zero, half', async () => {
    const { prisma, service } = buildAfter([NONE, FULL]);
    const expected = Math.round(12000 * (1200 / 2550));
    const result = await service.preview('tenant-1', 'employee-1', JUNE, HALF);
    expect(result.remainingAfterMinutes).toBe(expected);
    expect(result.averageBeforeMinutes).toBe(510);

    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      JUNE,
      HALF,
    );
    // The current year, and last year's conversion factor for a later carry-over.
    expect(prisma.employeeLeaveBalance.upsert).toHaveBeenCalledTimes(2);
    expect(
      prisma.employeeLeaveBalance.upsert.mock.calls[0][0].update
        .allowance_minutes,
    ).toBe(expected);
    expect(prisma.employeeLeaveBalance.upsert.mock.calls[1][0].update).toEqual({
      next_year_factor: { multiply: 1200 / 2550 },
    });
  });

  it('allows a planned week without working time', async () => {
    const { service } = buildAfter([FULL]);
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      new Date('2026-09-01T00:00:00.000Z'),
      NONE,
    );
    expect(result.blocked).toBe(false);
    expect(result.neighbourConflict).toBe(false);
  });

  it('locks the employee before reading anything the conversion depends on', async () => {
    const { prisma, service } = build();
    await service.applyOnCreate(
      prisma as never,
      'tenant-1',
      'employee-1',
      JUNE,
      HALF,
    );
    expect(prisma.employee.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'employee-1', tenant_id: 'tenant-1' },
      data: { updatedAt: expect.any(Date) },
    });
    const locked = prisma.employee.updateMany.mock.invocationCallOrder[0];
    for (const read of [
      prisma.employeeWorkSchedule.findMany,
      prisma.employee.findFirst,
      prisma.employeeLeaveBalance.findFirst,
      prisma.leaveRequest.findMany,
    ]) {
      expect(locked).toBeLessThan(
        (read as Mock).mock.invocationCallOrder[0],
      );
    }
  });

  it('previews the refusal of a planned successor with other weekly minutes', async () => {
    const { service } = build({
      employeeWorkSchedule: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([{ days: FULL }]),
      },
    });
    const result = await service.preview('tenant-1', 'employee-1', JUNE, HALF);
    expect(result.neighbourConflict).toBe(true);
  });

  it('previews the refusal of a planned version moved to today', async () => {
    const { prisma, service } = build();
    const result = await service.preview(
      'tenant-1',
      'employee-1',
      new Date('2026-06-15T00:00:00.000Z'),
      HALF,
      'planned-1',
    );
    expect(result.neighbourConflict).toBe(true);
    expect(result.applies).toBe(false);
    expect(result.remainingAfterMinutes).toBe(result.remainingBeforeMinutes);
    for (const [args] of prisma.employeeWorkSchedule.findMany.mock.calls) {
      expect(args.where.id).toEqual({ not: 'planned-1' });
    }
  });
});
