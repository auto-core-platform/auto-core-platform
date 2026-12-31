import { ForbiddenException } from '@nestjs/common';
import { LeaveType } from '@prisma/client';
import { HrAttendanceCalendarService } from './hr-attendance-calendar.service.js';
import { HrWorkdayService } from './hr-workday.service.js';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Mon-Fri 08:00-16:30 with a 30 min break = 480 min. */
const schedule = {
  employee_id: 'emp-1',
  site_id: null,
  effective_from: day('2025-01-01'),
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_working: weekday <= 5,
    start_time: '08:00',
    end_time: '16:30',
    break_minutes: 30,
  })),
};

const holiday = {
  id: 'h-1',
  name: 'Mariä Empfängnis',
  observed_on: day('2020-12-08'),
  repeats_annually: true,
  is_closed: true,
};

const leave = (from: string, to: string, type: LeaveType, minutes: number) => ({
  employee_id: 'emp-1',
  start_on: day(from),
  end_on: day(to),
  leave_type: type,
  day_part: 'FULL',
  minutes_charged: minutes,
});

describe('HrAttendanceCalendarService (AUT-3015)', () => {
  const prisma = {
    employee: { findMany: jest.fn() },
    leaveRequest: { findMany: jest.fn() },
    employeeWorkSchedule: { findMany: jest.fn() },
    site: { findMany: jest.fn() },
  };
  const identity = { assertAttendanceReportReader: jest.fn() };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
  };
  const workdays = new HrWorkdayService(
    prisma as never,
    {} as never,
    {} as never,
  );
  jest.spyOn(workdays, 'loadTenantCalendar').mockResolvedValue({
    timezone: 'Europe/Vienna',
    openingHours: [],
    holidays: [holiday as never],
  });
  const service = new HrAttendanceCalendarService(
    prisma as never,
    identity as never,
    tenantContext as never,
    workdays,
    { listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']) } as never,
  );
  const range = { from: '2025-12-05', to: '2025-12-09' };

  beforeEach(() => {
    identity.assertAttendanceReportReader.mockReset();
    prisma.employee.findMany.mockResolvedValue([
      { id: 'emp-1', is_active: true, hired_on: null },
    ]);
    prisma.employeeWorkSchedule.findMany.mockResolvedValue([schedule]);
    prisma.leaveRequest.findMany.mockResolvedValue([]);
  });

  it('lists scheduled days and the yearly holiday, and leaves out the free weekend', async () => {
    const rows = await service.getCalendarDays(range);
    expect(rows.map((r) => [r.day, r.holidayName, r.expectedWork])).toEqual([
      ['2025-12-05', null, true],
      ['2025-12-08', 'Mariä Empfängnis', false],
      ['2025-12-09', null, true],
    ]);
  });

  it('splits a range by the schedule and keeps the stored minutes of a single-day booking', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('2025-12-05', '2025-12-08', LeaveType.VACATION, 480),
      leave('2025-12-09', '2025-12-09', LeaveType.TIME_OFF_IN_LIEU, 240),
    ]);
    const rows = await service.getCalendarDays(range);
    expect(rows.map((r) => [r.day, r.absences])).toEqual([
      ['2025-12-05', [{ type: 'VACATION', minutes: 480 }]],
      ['2025-12-06', [{ type: 'VACATION', minutes: 0 }]],
      ['2025-12-07', [{ type: 'VACATION', minutes: 0 }]],
      ['2025-12-08', [{ type: 'VACATION', minutes: 0 }]],
      ['2025-12-09', [{ type: 'TIME_OFF_IN_LIEU', minutes: 240 }]],
    ]);
  });

  it('gives a day with vacation and uncredited sick leave its hours once, on the vacation (AUT-3088)', async () => {
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('2025-12-05', '2025-12-05', LeaveType.SICK, 480),
      leave('2025-12-05', '2025-12-09', LeaveType.VACATION, 960),
    ]);
    const rows = await service.getCalendarDays(range);
    expect(rows[0].absences).toEqual([
      { type: 'SICK', minutes: 0 },
      { type: 'VACATION', minutes: 480 },
    ]);
  });

  it('gives no minutes for a range without a work schedule', async () => {
    prisma.employeeWorkSchedule.findMany.mockResolvedValue([]);
    prisma.leaveRequest.findMany.mockResolvedValue([
      leave('2025-12-05', '2025-12-06', LeaveType.SICK, 480),
    ]);
    const rows = await service.getCalendarDays(range);
    expect(rows[0]).toMatchObject({
      absences: [{ type: 'SICK', minutes: null }],
      expectedWork: false,
    });
  });

  it('expects no work before hiring or from an inactive employee', async () => {
    prisma.employee.findMany.mockResolvedValue([
      { id: 'emp-1', is_active: true, hired_on: day('2025-12-09') },
      { id: 'emp-2', is_active: false, hired_on: null },
    ]);
    const rows = await service.getCalendarDays(range);
    expect(
      rows.filter((r) => r.expectedWork).map((r) => [r.employeeId, r.day]),
    ).toEqual([['emp-1', '2025-12-09']]);
  });

  it('limits every query to the tenant and booked absences', async () => {
    await service.getCalendarDays(range);
    expect(prisma.employee.findMany.mock.lastCall?.[0]).toMatchObject({
      where: { tenant_id: 'tenant-1' },
    });
    expect(prisma.leaveRequest.findMany.mock.lastCall?.[0]).toMatchObject({
      where: { tenant_id: 'tenant-1', status: 'BOOKED' },
    });
    expect(
      prisma.employeeWorkSchedule.findMany.mock.lastCall?.[0],
    ).toMatchObject({ where: { tenant_id: 'tenant-1' } });
  });

  it.each([
    ['2025-12-09', '2025-12-05'],
    ['2025-11-01', '2025-12-05'],
  ])('rejects the range %s..%s', async (from, to) => {
    await expect(service.getCalendarDays({ from, to })).rejects.toThrow(
      /date/i,
    );
  });

  it('rejects callers who are not report readers', async () => {
    identity.assertAttendanceReportReader.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(service.getCalendarDays(range)).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('HrAttendanceCalendarService home sites (AUT-3027)', () => {
  const prisma = {
    employee: { findMany: jest.fn() },
    site: { findMany: jest.fn() },
  };
  const identity = { assertAttendanceReportReader: jest.fn() };
  const service = new HrAttendanceCalendarService(
    prisma as never,
    identity as never,
    { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
    {} as never,
    {
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['main', 'grz']),
    } as never,
  );
  const version = (from: string, siteId: string | null) => ({
    effective_from: day(from),
    site_id: siteId,
    site: siteId ? { name: `Site ${siteId}` } : null,
  });
  const sites = [{ id: 'main', name: 'Site main' }];

  beforeEach(() => {
    identity.assertAttendanceReportReader.mockReset();
    prisma.site.findMany.mockResolvedValue(sites);
  });

  it('takes the version in force on the day, else the first one, else none', async () => {
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'moved',
        workSchedules: [
          version('2025-07-01', 'grz'),
          version('2025-01-01', 'main'),
        ],
      },
      { id: 'later', workSchedules: [version('2025-09-01', 'grz')] },
      { id: 'open', workSchedules: [version('2025-01-01', null)] },
      { id: 'none', workSchedules: [] },
    ]);
    const result = await service.getHomeSites('2025-06-30');
    expect(result.sites).toEqual(sites);
    expect(result.employees.map((e) => [e.employeeId, e.siteName])).toEqual([
      ['moved', 'Site main'],
      ['later', 'Site grz'],
      ['open', null],
      ['none', null],
    ]);
  });

  it('omits employees assigned to an unauthorized site (S22)', async () => {
    prisma.employee.findMany.mockResolvedValue([
      { id: 'emp-allowed', workSchedules: [version('2025-01-01', 'main')] },
      { id: 'emp-other', workSchedules: [version('2025-01-01', 'other')] },
    ]);
    const result = await service.getHomeSites('2025-06-30');
    expect(result.employees.map((e) => e.employeeId)).toEqual(['emp-allowed']);
  });

  it('limits sites, employees and schedules to the tenant', async () => {
    prisma.employee.findMany.mockResolvedValue([]);
    await service.getHomeSites('2025-06-30');
    expect(prisma.site.findMany.mock.lastCall?.[0]).toMatchObject({
      where: { tenant_id: 'tenant-1', is_active: true },
    });
    expect(prisma.employee.findMany.mock.lastCall?.[0]).toMatchObject({
      where: { tenant_id: 'tenant-1' },
      select: { workSchedules: { where: { tenant_id: 'tenant-1' } } },
    });
  });

  it('rejects callers who are not report readers', async () => {
    identity.assertAttendanceReportReader.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(service.getHomeSites('2025-06-30')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
