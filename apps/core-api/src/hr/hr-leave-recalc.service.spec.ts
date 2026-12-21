import { HrLeaveRecalcService } from './hr-leave-recalc.service.js';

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
    leaveRequest: { findMany: jest.fn(), updateMany: jest.fn() },
  };
  const tenantContext = { getTenantId: jest.fn() };
  const workday = {
    loadTenantCalendar: jest.fn(),
    loadSchedulesByEmployee: jest.fn(),
    sumChargeable: jest.fn(),
  };
  const hooks = { register: jest.fn() };
  let service: HrLeaveRecalcService;

  beforeEach(() => {
    jest.resetAllMocks();
    tenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    workday.loadTenantCalendar.mockResolvedValue(calendar);
    workday.loadSchedulesByEmployee.mockResolvedValue(new Map());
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

  it('forwards openingHoursBySite from tenant calendar to sumChargeable', async () => {
    const openingHoursBySite = new Map([['site-graz', []]]);
    workday.loadTenantCalendar.mockResolvedValue({
      ...calendar,
      openingHoursBySite,
    });
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('s', '2027-04-12', '2027-04-16', 2160),
    ]);
    workday.sumChargeable.mockReturnValue({ minutes: 2700, workdays: 5 });

    const result = await service.recalculateActiveLeaves();

    expect(workday.sumChargeable).toHaveBeenCalledWith(
      expect.any(Array),
      [],
      calendar.openingHours,
      calendar.holidays,
      openingHoursBySite,
    );
    expect(result.refundedMinutes).toBe(-540);
  });
});
