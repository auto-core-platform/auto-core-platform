import { ForbiddenException } from '@nestjs/common';
import { HrStaffAvailabilityService } from './hr-staff-availability.service.js';
import { HrWorkdayService } from './hr-workday.service.js';

const TENANT_ID = '00000000-0000-4000-8000-0000000000a1';
const SITE_ID = '00000000-0000-4000-8000-0000000000b1';
const EMPLOYEE_ID = '00000000-0000-4000-8000-0000000000c1';
const AVAILABILITY_DATE = '2026-11-03';

const EMPLOYEE_2_ID = '00000000-0000-4000-8000-0000000000c2';
const EMPLOYEE_3_ID = '00000000-0000-4000-8000-0000000000c3';

function scheduleRow(
  employeeId: string,
  effectiveFrom: string,
  start: string,
  siteId: string | null = SITE_ID,
) {
  return {
    employee_id: employeeId,
    site_id: siteId,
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
    workshopOpeningHour: { findMany: jest.fn().mockResolvedValue([]) },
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
    getSettingsForSite: jest.fn().mockResolvedValue({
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
  return { service, prisma, siteContext, workshopSettings };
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
          leave_day_part: null,
        },
      ],
    });
  });

  it('reports leave_day_part for half-day leave', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.leaveRequest.findMany.mockResolvedValue([
      { employee_id: EMPLOYEE_ID, day_part: 'MORNING' },
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    expect(result.employees[0]).toMatchObject({
      on_leave: true,
      leave_day_part: 'MORNING',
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

    expect(prisma.employeeWorkSchedule.findMany).toHaveBeenCalledTimes(2);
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

    const args = prisma.employeeWorkSchedule.findMany.mock.calls[1][0];
    expect(args.where).toEqual({
      tenant_id: TENANT_ID,
      employee_id: { in: [EMPLOYEE_ID] },
      effective_from: { lte: new Date('2026-11-03T00:00:00.000Z') },
    });
    expect(args.orderBy).toEqual({ effective_from: 'desc' });
    expect(result.employees[0].scheduled_hours).toBe('6.00');
  });

  it('excludes an employee assigned to another site from getStaffAvailability (S22)', async () => {
    const { service, prisma } = createService('ADMIN');
    prisma.employee.findMany.mockResolvedValue([
      { id: EMPLOYEE_ID, name: 'Site A', role: 'MECHANIC' },
      { id: EMPLOYEE_2_ID, name: 'Site B', role: 'MECHANIC' },
    ]);
    prisma.employeeWorkSchedule.findMany.mockResolvedValue([
      scheduleRow(EMPLOYEE_ID, '2026-01-01', '08:00', SITE_ID),
      scheduleRow(EMPLOYEE_2_ID, '2026-01-01', '08:00', 'other-site-id'),
    ]);

    const result = await service.getStaffAvailability({
      date: AVAILABILITY_DATE,
    });

    expect(result.employees.map((e) => e.employee_id)).toEqual([EMPLOYEE_ID]);
  });

  describe('holidays of the requested site', () => {
    const OTHER_SITE_ID = '00000000-0000-4000-8000-0000000000b2';
    const holidayRow = (siteId: string, isClosed: boolean) => ({
      site_id: siteId,
      observed_on: new Date(`${AVAILABILITY_DATE}T00:00:00.000Z`),
      repeats_annually: false,
      is_closed: isClosed,
    });

    // Behaves like the database: applies the site_id filter of the where clause
    // (equality, `in`, or none), so an unscoped query returns every row.
    function holidayDb(rows: ReturnType<typeof holidayRow>[]) {
      return jest.fn(
        ({ where }: { where: { site_id?: string | { in: string[] } } }) => {
          const filter = where.site_id;
          return Promise.resolve(
            rows.filter((row) =>
              filter === undefined
                ? true
                : typeof filter === 'string'
                  ? row.site_id === filter
                  : filter.in.includes(row.site_id),
            ),
          );
        },
      );
    }

    function setup(rows: ReturnType<typeof holidayRow>[]) {
      const ctx = createService('ADMIN');
      ctx.prisma.employeeWorkSchedule.findMany.mockResolvedValue([
        scheduleRow(EMPLOYEE_ID, '2026-01-01', '08:00'),
      ]);
      ctx.prisma.workshopHoliday.findMany = holidayDb(rows);
      return ctx;
    }

    it.each([
      [
        'closed holiday of the requested site',
        [holidayRow(SITE_ID, true)],
        '0.00',
      ],
      [
        'half holiday of the requested site',
        [holidayRow(SITE_ID, false)],
        '8.00',
      ],
      ['normal working day', [], '8.00'],
      [
        'closed holiday of another site only',
        [holidayRow(OTHER_SITE_ID, true)],
        '8.00',
      ],
    ])('%s -> scheduled_hours %s', async (_name, rows, expected) => {
      const { service, prisma } = setup(rows);

      const result = await service.getStaffAvailability({
        date: AVAILABILITY_DATE,
      });

      expect(result.employees[0].scheduled_hours).toBe(expected);
      // scoped to the requested site, not tenant-wide or all authorized sites
      expect(prisma.workshopHoliday.findMany).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID, site_id: SITE_ID },
      });
    });

    it('returns 0.00 on a weekday the site has closed', async () => {
      const { service, workshopSettings } = setup([]);
      workshopSettings.getSettingsForSite.mockResolvedValue({
        timezone: 'Europe/Vienna',
        openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          is_closed: weekday === 2,
        })),
      });

      const result = await service.getStaffAvailability({
        date: AVAILABILITY_DATE,
      });

      expect(result.employees[0].scheduled_hours).toBe('0.00');
    });

    describe('parity with the leave preview (HrWorkdayService)', () => {
      it.each([
        ['closed holiday of the requested site', [holidayRow(SITE_ID, true)]],
        ['half holiday of the requested site', [holidayRow(SITE_ID, false)]],
        ['normal working day', []],
        [
          'closed holiday of another site only',
          [holidayRow(OTHER_SITE_ID, true)],
        ],
      ])('%s: MCP hours equal preview hours', async (_name, rows) => {
        const { service, prisma, siteContext, workshopSettings } = setup(rows);
        const workday = new HrWorkdayService(
          prisma as never,
          {
            readSettings: jest.fn().mockResolvedValue({
              id: SITE_ID,
              ...(await workshopSettings.getSettingsForSite(
                TENANT_ID,
                SITE_ID,
              )),
            }),
          } as never,
          {} as never,
        );

        const mcp = await service.getStaffAvailability({
          date: AVAILABILITY_DATE,
        });
        const preview = await workday.countChargeableMinutesForTenant(
          TENANT_ID,
          EMPLOYEE_ID,
          AVAILABILITY_DATE,
          AVAILABILITY_DATE,
        );

        expect(mcp.employees[0].scheduled_hours).toBe(
          (preview.minutesCharged / 60).toFixed(2),
        );
      });
    });
  });
});
