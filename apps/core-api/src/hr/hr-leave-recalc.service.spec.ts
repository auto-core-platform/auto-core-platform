import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HrLeaveRecalcService } from './hr-leave-recalc.service.js';
import { HrWorkdayService } from './hr-workday.service.js';

const TENANT_ID = 'tenant-1';
const calendar = { timezone: 'Europe/Vienna', openingHours: [], holidays: [] };

function leave(
  id: string,
  start: string,
  end: string,
  minutes: number,
  dayPart = 'FULL',
) {
  return {
    id,
    employee_id: `emp-${id}`,
    start_on: new Date(`${start}T00:00:00.000Z`),
    end_on: new Date(`${end}T00:00:00.000Z`),
    minutes_charged: minutes,
    day_part: dayPart,
  };
}

describe('HrLeaveRecalcService', () => {
  const prisma = {
    leaveRequest: { findMany: vi.fn(), updateMany: vi.fn() },
  };
  const tenantContext = { getTenantId: vi.fn() };
  const workday = {
    loadTenantCalendar: vi.fn(),
    loadSchedulesByEmployee: vi.fn(),
    loadSiteCalendars: vi.fn(),
    sumChargeable: vi.fn(),
  };
  const hooks = { register: vi.fn() };
  let service: HrLeaveRecalcService;

  beforeEach(() => {
    vi.resetAllMocks();
    tenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    workday.loadTenantCalendar.mockResolvedValue(calendar);
    workday.loadSchedulesByEmployee.mockResolvedValue(new Map());
    workday.loadSiteCalendars.mockResolvedValue(new Map());
    service = new HrLeaveRecalcService(
      prisma as never,
      tenantContext as never,
      workday as never,
      hooks as never,
    );
  });

  it('registers itself as holiday change handler', () => {
    service.onModuleInit();
    expect(hooks.register).toHaveBeenCalledTimes(1);
  });

  it('re-charges changed bookings and sums the refund', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('a', '2027-01-01', '2027-01-08', 3060),
      leave('b', '2026-12-23', '2026-12-28', 2040),
    ]);
    workday.sumChargeable
      .mockReturnValueOnce({ minutes: 2040, workdays: 4 })
      .mockReturnValueOnce({ minutes: 2040, workdays: 4 });

    const result = await service.recalculateActiveLeaves(
      '2026-01-01',
      '2027-12-31',
    );

    expect(result).toEqual({
      recalculatedLeaves: 1,
      refundedMinutes: 1020,
      skippedLeaves: 0,
    });
    expect(workday.loadSchedulesByEmployee).toHaveBeenCalledTimes(1);
    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: TENANT_ID,
        status: { in: ['BOOKED', 'REQUESTED'] },
        leave_type: 'VACATION',
      }),
    });
    expect(prisma.leaveRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', tenant_id: TENANT_ID },
      data: { minutes_charged: 2040 },
    });
  });

  it('returns zero counts when no booking is affected', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([]);

    await expect(service.recalculateActiveLeaves()).resolves.toEqual({
      recalculatedLeaves: 0,
      refundedMinutes: 0,
      skippedLeaves: 0,
    });
    expect(prisma.leaveRequest.updateMany).not.toHaveBeenCalled();
  });

  it('charges a holiday-only booking 0 minutes', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('c', '2026-12-25', '2026-12-25', 510),
    ]);
    workday.sumChargeable.mockReturnValue({ minutes: 0, workdays: 0 });

    const result = await service.recalculateActiveLeaves();

    expect(result).toEqual({
      recalculatedLeaves: 1,
      refundedMinutes: 510,
      skippedLeaves: 0,
    });
    expect(prisma.leaveRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'c', tenant_id: TENANT_ID },
      data: { minutes_charged: 0 },
    });
  });

  it('counts a booking without work schedule as skipped and continues', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('d', '2027-01-01', '2027-01-08', 3060),
      leave('e', '2027-01-01', '2027-01-08', 3060),
    ]);
    workday.sumChargeable
      .mockImplementationOnce(() => {
        throw new Error('No work schedule found');
      })
      .mockReturnValueOnce({ minutes: 2040, workdays: 4 });

    const result = await service.recalculateActiveLeaves();

    expect(result).toEqual({
      recalculatedLeaves: 1,
      refundedMinutes: 1020,
      skippedLeaves: 1,
    });
  });

  it('reports a negative refund when a booking is charged more', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('f', '2027-01-01', '2027-01-08', 2040),
    ]);
    workday.sumChargeable.mockReturnValue({ minutes: 3060, workdays: 6 });

    const result = await service.recalculateActiveLeaves();

    expect(result.refundedMinutes).toBe(-1020);
  });

  it('keeps a half day at half the recalculated day minutes', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('h', '2026-12-24', '2026-12-24', 255, 'MORNING'),
    ]);
    workday.sumChargeable.mockReturnValue({ minutes: 480, workdays: 1 });

    const result = await service.recalculateActiveLeaves();

    expect(prisma.leaveRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'h', tenant_id: TENANT_ID },
      data: { minutes_charged: 240 },
    });
    expect(result.refundedMinutes).toBe(15);
  });

  it('loads site calendars from employee schedules and passes them to sumChargeable', async () => {
    const schedulesMap = new Map([
      [
        'emp-s',
        [
          {
            effective_from: new Date('2027-01-01T00:00:00.000Z'),
            site_id: 'site-wien',
            days: [],
          },
          {
            effective_from: new Date('2027-04-07T00:00:00.000Z'),
            site_id: 'site-graz',
            days: [],
          },
        ],
      ],
    ]);
    const siteCalendars = new Map([
      ['site-wien', { openingHours: [], holidays: [] }],
      ['site-graz', { openingHours: [], holidays: [] }],
    ]);
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('s', '2027-04-05', '2027-04-09', 2040),
    ]);
    workday.loadSchedulesByEmployee.mockResolvedValue(schedulesMap);
    workday.loadSiteCalendars.mockResolvedValue(siteCalendars);
    workday.sumChargeable.mockReturnValue({ minutes: 1530, workdays: 3 });

    const result = await service.recalculateActiveLeaves();

    expect(workday.loadSiteCalendars).toHaveBeenCalledWith(TENANT_ID, [
      'site-wien',
      'site-graz',
    ]);
    expect(workday.sumChargeable).toHaveBeenCalledWith(
      expect.any(Array),
      schedulesMap.get('emp-s'),
      calendar.openingHours,
      calendar.holidays,
      siteCalendars,
    );
    expect(result).toEqual({
      recalculatedLeaves: 1,
      refundedMinutes: 510,
      skippedLeaves: 0,
    });
  });

  it('keeps Graz 5-day leave unchanged when a Wien-only manager triggers recalculation and Wien is closed on Wednesday', async () => {
    const hoursForSite = (siteId: string, closedWeekdays: number[]) =>
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        id: `${siteId}-${weekday}`,
        tenant_id: TENANT_ID,
        site_id: siteId,
        weekday,
        is_closed: closedWeekdays.includes(weekday),
        open_time: '08:00',
        close_time: '17:00',
        break_start: null,
        break_end: null,
      }));
    const wienHours = hoursForSite('site-wien', [3, 6, 7]);
    const grazHours = hoursForSite('site-graz', [6, 7]);
    const grazSchedule = {
      employee_id: 'emp-graz',
      site_id: 'site-graz',
      effective_from: new Date('2026-01-01T00:00:00.000Z'),
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        is_working: weekday <= 5,
        start_time: '08:00',
        end_time: '17:30',
        break_minutes: 30,
      })),
    };

    const realPrisma = {
      leaveRequest: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'leave-graz',
            employee_id: 'emp-graz',
            start_on: new Date('2027-04-12T00:00:00.000Z'),
            end_on: new Date('2027-04-16T00:00:00.000Z'),
            minutes_charged: 5 * 540,
            day_part: 'FULL',
          },
        ]),
        updateMany: vi.fn(),
      },
      employeeWorkSchedule: {
        findMany: vi.fn().mockResolvedValue([grazSchedule]),
      },
      workshopOpeningHour: {
        findMany: vi.fn().mockResolvedValue(grazHours),
      },
      workshopHoliday: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const realWorkday = new HrWorkdayService(
      realPrisma as never,
      {
        readSettings: vi.fn().mockResolvedValue({
          timezone: 'Europe/Vienna',
          openingHours: wienHours,
        }),
      } as never,
      {} as never,
    );
    const realRecalc = new HrLeaveRecalcService(
      realPrisma as never,
      tenantContext as never,
      realWorkday,
      hooks as never,
    );

    const cal = await realWorkday.loadTenantCalendar(TENANT_ID);
    const preview = await realWorkday.countChargeable(
      TENANT_ID,
      'emp-graz',
      '2027-04-12',
      '2027-04-16',
      cal.timezone,
      cal.openingHours,
      cal.holidays,
    );
    const bookingMinutes = await realWorkday.countChargeableMinutes(
      TENANT_ID,
      'emp-graz',
      '2027-04-12',
      '2027-04-16',
      cal.timezone,
      cal.openingHours,
      cal.holidays,
    );
    const recalcResult = await realRecalc.recalculateActiveLeaves();

    expect(preview).toEqual({
      minutes: 5 * 540,
      workdays: 5,
      missingHolidayYear: 2027,
    });
    expect(bookingMinutes).toBe(5 * 540);
    expect(recalcResult).toEqual({
      recalculatedLeaves: 0,
      refundedMinutes: 0,
      skippedLeaves: 0,
    });
    expect(realPrisma.leaveRequest.updateMany).not.toHaveBeenCalled();
    expect(realPrisma.workshopOpeningHour.findMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID, site_id: { in: ['site-graz'] } },
      orderBy: { weekday: 'asc' },
    });
  });
});
