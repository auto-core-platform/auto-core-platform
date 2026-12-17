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
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: EMPLOYEE_ID, name: 'Mech Demo', role: 'MECHANIC' },
        ]),
    },
    employeeWorkSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
    attendanceEvent: {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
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
    getSettingsForSite: jest
      .fn()
      .mockResolvedValue({
        timezone: 'Europe/Vienna',
        openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          is_closed: false,
        })),
      }),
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

  const LATEST = new Date('2026-11-03T07:00:00.000Z');

  it.each([
    ['CLOCK_IN', true],
    ['PAUSE', true],
    ['CLOCK_OUT', false],
  ])(
    'derives present_now from the single latest event (%s)',
    async (type, expected) => {
      const { service, prisma } = createService('ADMIN');
      prisma.attendanceEvent.groupBy.mockResolvedValue([
        { employee_id: EMPLOYEE_ID, _max: { occurred_at: LATEST } },
      ]);
      prisma.attendanceEvent.findMany.mockResolvedValue([
        { employee_id: EMPLOYEE_ID, type },
      ]);

      const result = await service.getStaffAvailability({
        date: AVAILABILITY_DATE,
      });

      expect(result.employees[0].present_now).toBe(expected);
    },
  );

  it('reads only effective events at the newest instant, never the history', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.attendanceEvent.groupBy.mockResolvedValue([
      { employee_id: EMPLOYEE_ID, _max: { occurred_at: LATEST } },
    ]);

    await service.getStaffAvailability({ date: AVAILABILITY_DATE });

    const effective = {
      voids_original: false,
      corrections: { none: { voids_original: true } },
    };
    const groupArgs = prisma.attendanceEvent.groupBy.mock.calls[0][0];
    expect(groupArgs.by).toEqual(['employee_id']);
    expect(groupArgs.where).toMatchObject({
      tenant_id: TENANT_ID,
      ...effective,
    });
    const findArgs = prisma.attendanceEvent.findMany.mock.calls[0][0];
    expect(findArgs.where).toMatchObject({
      tenant_id: TENANT_ID,
      ...effective,
      OR: [{ employee_id: EMPLOYEE_ID, occurred_at: LATEST }],
    });
  });

  it('tie on occurred_at: the newest createdAt wins', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.attendanceEvent.groupBy.mockResolvedValue([
      { employee_id: EMPLOYEE_ID, _max: { occurred_at: LATEST } },
    ]);
    // ordered createdAt desc: clock-out was recorded last
    prisma.attendanceEvent.findMany.mockResolvedValue([
      { employee_id: EMPLOYEE_ID, type: 'CLOCK_OUT' },
      { employee_id: EMPLOYEE_ID, type: 'CLOCK_IN' },
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    expect(result.employees[0].present_now).toBe(false);
    expect(prisma.attendanceEvent.findMany.mock.calls[0][0].orderBy).toEqual([
      { createdAt: 'desc' },
    ]);
  });

  it('queries versions effective on the date, newest first, and ignores later ones', async () => {
    const { service, prisma } = createService('ADMIN');
    // a version starting after the queried date is filtered out by the query
    prisma.employeeWorkSchedule.findMany.mockResolvedValue([
      scheduleRow(EMPLOYEE_ID, '2026-01-01', '10:00'),
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    const args = prisma.employeeWorkSchedule.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      tenant_id: TENANT_ID,
      employee_id: { in: [EMPLOYEE_ID] },
      effective_from: { lte: new Date('2026-11-03T00:00:00.000Z') },
    });
    expect(args.orderBy).toEqual({ effective_from: 'desc' });
    expect(result.employees[0].scheduled_hours).toBe('6.00');
  });

  describe('holidays of the requested site', () => {
    const holiday = (is_closed: boolean) => ({
      observed_on: new Date(`${AVAILABILITY_DATE}T00:00:00.000Z`),
      repeats_annually: false,
      is_closed,
    });

    async function hoursWith(holidays: unknown[]) {
      const { service, prisma } = createService('ADMIN');
      prisma.employeeWorkSchedule.findMany.mockResolvedValue([
        scheduleRow(EMPLOYEE_ID, '2026-01-01', '08:00'),
      ]);
      prisma.workshopHoliday.findMany.mockResolvedValue(holidays);
      const result = await service.getStaffAvailability({
        date: AVAILABILITY_DATE,
      });
      return { result, prisma };
    }

    it('returns 0.00 on a closed holiday of the requested site', async () => {
      const { result, prisma } = await hoursWith([holiday(true)]);

      expect(result.employees[0].scheduled_hours).toBe('0.00');
      // loaded for the requested site only, not all authorized sites
      expect(prisma.workshopHoliday.findMany).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID, site_id: SITE_ID },
      });
    });

    it('keeps the scheduled hours on a half holiday', async () => {
      const { result } = await hoursWith([holiday(false)]);

      expect(result.employees[0].scheduled_hours).toBe('8.00');
    });

    it('keeps the scheduled hours on a normal working day', async () => {
      const { result } = await hoursWith([]);

      expect(result.employees[0].scheduled_hours).toBe('8.00');
    });

    it('ignores a closed holiday of another site (query is site-scoped)', async () => {
      const { service, prisma } = createService('ADMIN');
      prisma.employeeWorkSchedule.findMany.mockResolvedValue([
        scheduleRow(EMPLOYEE_ID, '2026-01-01', '08:00'),
      ]);
      const otherSite = '00000000-0000-4000-8000-0000000000b2';
      prisma.workshopHoliday.findMany.mockImplementation(
        ({ where }: { where: { site_id: string } }) =>
          Promise.resolve(where.site_id === otherSite ? [holiday(true)] : []),
      );

      const result = await service.getStaffAvailability({
        date: AVAILABILITY_DATE,
      });

      expect(result.employees[0].scheduled_hours).toBe('8.00');
    });
  });
});
