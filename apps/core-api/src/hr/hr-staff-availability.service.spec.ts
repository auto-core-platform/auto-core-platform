import { ForbiddenException } from '@nestjs/common';
import { HrStaffAvailabilityService } from './hr-staff-availability.service.js';

const TENANT_ID = '00000000-0000-4000-8000-0000000000a1';
const SITE_ID = '00000000-0000-4000-8000-0000000000b1';
const EMPLOYEE_ID = '00000000-0000-4000-8000-0000000000c1';
const AVAILABILITY_DATE = '2026-11-03';

const EMPLOYEE_2_ID = '00000000-0000-4000-8000-0000000000c2';
const EMPLOYEE_3_ID = '00000000-0000-4000-8000-0000000000c3';

function scheduleRow(employeeId: string, effectiveFrom: string, start: string) {
  return {
    employee_id: employeeId,
    effective_from: new Date(`${effectiveFrom}T00:00:00.000Z`),
    days: [
      {
        weekday: 2,
        is_working: true,
        start_time: start,
        end_time: '16:00',
        break_minutes: 0,
      },
    ],
  };
}

function createService(role: string) {
  const prisma = {
    employee: {
      findMany: jest.fn().mockResolvedValue([
        { id: EMPLOYEE_ID, name: 'Mech Demo', role: 'MECHANIC' },
      ]),
    },
    employeeWorkSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
  };
  const siteContext = {
    getSiteId: jest.fn().mockResolvedValue(SITE_ID),
    listAuthorizedSiteIds: jest.fn().mockResolvedValue([SITE_ID]),
  };
  const workSchedule = {
    resolveScheduleForDate: jest.fn().mockResolvedValue({ days: [] }),
  };
  const workshopSettings = {
    getSettingsForSite: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
  };
  const service = new HrStaffAvailabilityService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    workSchedule as never,
    workshopSettings as never,
  );
  return { service, prisma };
}

describe('HrStaffAvailabilityService', () => {
  it('returns the day availability to an ADMIN caller', async () => {
    const { service } = createService('ADMIN');

    await expect(
      service.getStaffAvailability({ date: AVAILABILITY_DATE }),
    ).resolves.toEqual({
      date: AVAILABILITY_DATE,
      site_id: SITE_ID,
      employees: [
        {
          employee_id: EMPLOYEE_ID,
          display_name: 'Mech Demo',
          role: 'MECHANIC',
          present_now: false,
          scheduled_hours: '0.00',
          on_leave: false,
        },
      ],
    });
  });

  it('returns MCP not_permitted for non-admin callers', async () => {
    const { service, prisma } = createService('SALES');

    await expect(
      service.getStaffAvailability({ date: AVAILABILITY_DATE }),
    ).rejects.toMatchObject({
      response: {
        code: 'not_permitted',
        message: 'Tenant admin access is required.',
      },
    });
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it('refuses a caller whose role is not a tenant role', async () => {
    const { service, prisma } = createService('TECH');

    await expect(
      service.getStaffAvailability({ date: AVAILABILITY_DATE }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it('uses one schedule query, the newest version and 0.00 without a schedule', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.employee.findMany.mockResolvedValue([
      { id: EMPLOYEE_ID, name: 'A', role: 'MECHANIC' },
      { id: EMPLOYEE_2_ID, name: 'B', role: 'MECHANIC' },
      { id: EMPLOYEE_3_ID, name: 'C', role: 'MECHANIC' },
    ]);
    // rows arrive newest first (effective_from desc); employee 3 has none
    prisma.employeeWorkSchedule.findMany.mockResolvedValue([
      scheduleRow(EMPLOYEE_ID, '2026-10-01', '08:00'),
      scheduleRow(EMPLOYEE_ID, '2026-01-01', '12:00'),
      scheduleRow(EMPLOYEE_2_ID, '2026-01-01', '10:00'),
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    expect(prisma.employeeWorkSchedule.findMany).toHaveBeenCalledTimes(1);
    expect(result.employees.map((e) => e.scheduled_hours)).toEqual([
      '8.00',
      '6.00',
      '0.00',
    ]);
  });

  it('loads only the latest effective event per employee for present_now', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.attendanceEvent.findMany.mockResolvedValue([
      { employee_id: EMPLOYEE_ID, type: 'CLOCK_IN' },
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    const args = prisma.attendanceEvent.findMany.mock.calls[0][0];
    expect(args.distinct).toEqual(['employee_id']);
    expect(args.where.tenant_id).toBe(TENANT_ID);
    expect(result.employees[0].present_now).toBe(true);
  });

  it('does not count an employee whose latest effective event is clock-out', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.attendanceEvent.findMany.mockResolvedValue([
      { employee_id: EMPLOYEE_ID, type: 'CLOCK_OUT' },
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    expect(result.employees[0].present_now).toBe(false);
  });
});
