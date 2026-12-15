import { HrLeaveRecalcService } from './hr-leave-recalc.service.js';

const TENANT_ID = 'tenant-1';
const calendar = { timezone: 'Europe/Vienna', openingHours: [], holidays: [] };

function leave(id: string, start: string, end: string, minutes: number) {
  return {
    id,
    employee_id: `emp-${id}`,
    start_on: new Date(`${start}T00:00:00.000Z`),
    end_on: new Date(`${end}T00:00:00.000Z`),
    minutes_charged: minutes,
  };
}

describe('HrLeaveRecalcService', () => {
  const prisma = {
    leaveRequest: { findMany: jest.fn(), updateMany: jest.fn() },
  };
  const tenantContext = { getTenantId: jest.fn() };
  const workday = {
    loadTenantCalendar: jest.fn(),
    countChargeableMinutes: jest.fn(),
  };
  const audit = { recordTenantMutation: jest.fn() };
  let service: HrLeaveRecalcService;

  beforeEach(() => {
    jest.resetAllMocks();
    tenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    workday.loadTenantCalendar.mockResolvedValue(calendar);
    service = new HrLeaveRecalcService(
      prisma as never,
      tenantContext as never,
      workday as never,
      audit as never,
      { register: jest.fn() } as never,
    );
  });

  it('re-charges changed bookings, audits them and sums the refund', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('a', '2027-01-01', '2027-01-08', 3060),
      leave('b', '2026-12-23', '2026-12-28', 2040),
    ]);
    workday.countChargeableMinutes
      .mockResolvedValueOnce(2040)
      .mockResolvedValueOnce(2040);

    const result = await service.recalculateActiveLeaves(
      '2026-01-01',
      '2027-12-31',
    );

    expect(result).toEqual({ recalculatedLeaves: 1, refundedMinutes: 1020 });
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
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'a',
        source: 'HOLIDAY_RECALC',
        before: { minutes_charged: 3060 },
        after: { minutes_charged: 2040 },
      }),
    );
  });

  it('returns zero counts when no booking is affected', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([]);

    await expect(service.recalculateActiveLeaves()).resolves.toEqual({
      recalculatedLeaves: 0,
      refundedMinutes: 0,
    });
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('keeps a booking whose range would drop to zero minutes', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('c', '2026-12-25', '2026-12-25', 510),
    ]);
    workday.countChargeableMinutes.mockResolvedValue(0);

    const result = await service.recalculateActiveLeaves();

    expect(result.recalculatedLeaves).toBe(0);
    expect(prisma.leaveRequest.updateMany).not.toHaveBeenCalled();
  });
});
