import { BadRequestException, Injectable } from '@nestjs/common';
import {
  LeaveRequestStatus,
  LeaveType,
  type LeaveRequest,
  type WorkshopHoliday,
} from '@prisma/client';
import { findHoliday } from '../common/calendar/working-days.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  AttendanceCalendarDayDto,
  AttendanceDayAbsenceDto,
  AttendanceHomeSitesDto,
  QueryHrAttendanceDto,
} from './dto/hr-attendance.dto.js';
import { HrIdentityService } from './hr-identity.service.js';
import { loadAuthorizedEmployeeIds } from './hr-site-scope.js';
import {
  HrWorkdayService,
  enumerateIsoDates,
  type SiteCalendarData,
  type TenantCalendarData,
  type WorkScheduleRow,
} from './hr-workday.service.js';

const MAX_DAYS = 31;

type EmployeeRow = { id: string; is_active: boolean; hired_on: Date | null };

type AbsenceRow = Pick<
  LeaveRequest,
  | 'employee_id'
  | 'start_on'
  | 'end_on'
  | 'leave_type'
  | 'day_part'
  | 'minutes_charged'
>;

type EmployeeCalendar = {
  employee: EmployeeRow;
  schedules: WorkScheduleRow[];
  leaves: AbsenceRow[];
};

const isoDay = (value: Date) => value.toISOString().slice(0, 10);

/**
 * Per employee and local day: booked absences, holiday of the employee's site and whether work was scheduled
 * (AUT-3015). Read model of the month view and the payroll CSVs; absence notes are never loaded.
 */
@Injectable()
export class HrAttendanceCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: HrIdentityService,
    private readonly tenantContext: TenantContextService,
    private readonly workdays: HrWorkdayService,
    private readonly siteContext: SiteContextService,
  ) {}

  /**
   * Home site per employee on a day (AUT-3027): the site assignment of the work schedule version in force then, the
   * same one the workshop board checks. Before the first version, that first one counts.
   */
  async getHomeSites(day: string): Promise<AttendanceHomeSitesDto> {
    this.identity.assertAttendanceReportReader();
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const allowed = new Set(authorizedSiteIds);
    const [sites, employees] = await Promise.all([
      this.prisma.site.findMany({
        where: {
          tenant_id: tenantId,
          is_active: true,
          id: { in: authorizedSiteIds },
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.employee.findMany({
        where: { tenant_id: tenantId },
        select: {
          id: true,
          workSchedules: {
            where: { tenant_id: tenantId },
            select: {
              effective_from: true,
              site_id: true,
              site: { select: { name: true } },
            },
            orderBy: { effective_from: 'desc' },
          },
        },
      }),
    ]);
    return {
      sites,
      employees: employees
        .map(({ id, workSchedules }) => {
          const version =
            workSchedules.find((row) => isoDay(row.effective_from) <= day) ??
            workSchedules.at(-1);
          return {
            employeeId: id,
            siteId: version?.site_id ?? null,
            siteName: version?.site?.name ?? null,
          };
        })
        .filter((row) => row.siteId === null || allowed.has(row.siteId)),
    };
  }

  async getCalendarDays(
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceCalendarDayDto[]> {
    this.identity.assertAttendanceReportReader();
    const tenantId = await this.tenantContext.getTenantId();
    const days = enumerateIsoDates(query.from, query.to);
    if (days.length === 0) {
      throw new BadRequestException(
        'to date must be greater than or equal to from date',
      );
    }
    if (days.length > MAX_DAYS) {
      throw new BadRequestException('Date range cannot exceed 31 days');
    }

    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const authorizedEmployeeIds = await loadAuthorizedEmployeeIds(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      new Date(`${query.to}T00:00:00.000Z`),
      query.employeeId ? [query.employeeId] : undefined,
    );
    if (authorizedEmployeeIds.length === 0) {
      return [];
    }

    const [employees, leaves, fallback] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: authorizedEmployeeIds },
        },
        select: { id: true, is_active: true, hired_on: true },
      }),
      this.loadAbsences(tenantId, query, authorizedEmployeeIds),
      this.workdays.loadTenantCalendar(tenantId),
    ]);
    const schedules = await this.workdays.loadSchedulesByEmployee(
      tenantId,
      employees.map((employee) => employee.id),
      query.to,
    );
    const sites = await this.workdays.loadSiteCalendars(
      tenantId,
      [...schedules.values()].flatMap((rows) =>
        rows.flatMap((row) => (row.site_id ? [row.site_id] : [])),
      ),
    );

    return employees.flatMap((employee) => {
      const own: EmployeeCalendar = {
        employee,
        schedules: schedules.get(employee.id) ?? [],
        leaves: leaves.filter((leave) => leave.employee_id === employee.id),
      };
      return days.flatMap((day) => this.calendarDay(day, own, fallback, sites));
    });
  }

  private loadAbsences(
    tenantId: string,
    query: QueryHrAttendanceDto,
    employeeIds: string[],
  ): Promise<AbsenceRow[]> {
    return this.prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: employeeIds },
        status: LeaveRequestStatus.BOOKED,
        start_on: { lte: new Date(`${query.to}T00:00:00Z`) },
        end_on: { gte: new Date(`${query.from}T00:00:00Z`) },
      },
      orderBy: [{ start_on: 'asc' }, { day_part: 'asc' }],
      select: {
        employee_id: true,
        start_on: true,
        end_on: true,
        leave_type: true,
        day_part: true,
        minutes_charged: true,
      },
    });
  }

  /** Empty when there is nothing to say about the day. */
  private calendarDay(
    day: string,
    { employee, schedules, leaves }: EmployeeCalendar,
    fallback: TenantCalendarData,
    sites: ReadonlyMap<string, SiteCalendarData>,
  ): AttendanceCalendarDayDto[] {
    const current = schedules.filter((s) => isoDay(s.effective_from) <= day);
    const scheduled = this.scheduledMinutes(day, current, fallback, sites);
    const absences = absencesOn(day, leaves, scheduled);
    const holidayName = holidayNameOn(day, current, fallback, sites);
    const expectedWork = expectsWork(employee, day, scheduled);

    if (absences.length === 0 && !holidayName && !expectedWork) return [];
    return [
      {
        employeeId: employee.id,
        day,
        absences,
        holidayName,
        expectedWork,
      },
    ];
  }

  /** Minutes the schedule asks for on the day (0 on free days and holidays); null without a schedule. */
  private scheduledMinutes(
    day: string,
    current: WorkScheduleRow[],
    fallback: TenantCalendarData,
    sites: ReadonlyMap<string, SiteCalendarData>,
  ): number | null {
    if (current.length === 0) return null;
    return this.workdays.sumChargeable(
      [day],
      current,
      fallback.openingHours,
      fallback.holidays,
      sites,
    ).minutes;
  }
}

/** Holiday of the site of the schedule valid on the day, else of the default site. */
function holidayNameOn(
  day: string,
  current: readonly WorkScheduleRow[],
  fallback: TenantCalendarData,
  sites: ReadonlyMap<string, SiteCalendarData>,
): string | null {
  const siteId = current[current.length - 1]?.site_id;
  const holidays: WorkshopHoliday[] =
    (siteId ? sites.get(siteId) : undefined)?.holidays ?? fallback.holidays;
  return findHoliday(day, holidays)?.name ?? null;
}

function absencesOn(
  day: string,
  leaves: readonly AbsenceRow[],
  scheduled: number | null,
): AttendanceDayAbsenceDto[] {
  const absences = leaves
    .filter(
      (leave) => isoDay(leave.start_on) <= day && day <= isoDay(leave.end_on),
    )
    .map((leave) => ({
      type: leave.leave_type,
      // A single-day booking (also a half day) stores exactly its minutes; a range is split by the schedule.
      minutes:
        isoDay(leave.start_on) === isoDay(leave.end_on)
          ? leave.minutes_charged
          : scheduled,
    }));
  return capToScheduledDay(absences, scheduled);
}

/**
 * Two absences never carry more than the scheduled day (AUT-3088): vacation that stays charged carries the hours,
 * sick leave recorded on the same day only what is left of it.
 */
function capToScheduledDay(
  absences: AttendanceDayAbsenceDto[],
  scheduled: number | null,
): AttendanceDayAbsenceDto[] {
  if (scheduled === null) return absences;
  const vacationFirst = [...absences].sort(
    (a, b) =>
      Number(b.type === LeaveType.VACATION) -
      Number(a.type === LeaveType.VACATION),
  );
  let left = scheduled;
  for (const [index, absence] of vacationFirst.entries()) {
    if (absence.minutes === null) continue;
    if (index > 0) {
      absence.minutes = Math.max(0, Math.min(absence.minutes, left));
    }
    left -= absence.minutes;
  }
  return absences;
}

function expectsWork(
  employee: EmployeeRow,
  day: string,
  scheduled: number | null,
): boolean {
  const hired = !employee.hired_on || isoDay(employee.hired_on) <= day;
  return employee.is_active && hired && (scheduled ?? 0) > 0;
}
