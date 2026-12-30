import { BadRequestException, Injectable } from '@nestjs/common';
import { WorkshopHoliday, WorkshopOpeningHour } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  hasHolidayInYear,
  isShopFullyClosed,
} from '../common/calendar/working-days.js';
import {
  addIsoDays,
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from '../workshop/workshop-planner.time.js';
import { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import { expectedMinutesForScheduleDay } from './hr-work-schedule.time.js';
import { HrWorkScheduleService } from './hr-work-schedule.service.js';
import { LEAVE_ERROR_CODES } from './hr-leave.helpers.js';

export interface TenantCalendarData {
  timezone: string;
  openingHours: WorkshopOpeningHour[];
  holidays: WorkshopHoliday[];
}

export interface SiteCalendarData {
  openingHours: WorkshopOpeningHour[];
  holidays: WorkshopHoliday[];
}

export type WorkScheduleRow = {
  site_id?: string | null;
  effective_from: Date;
  days: Array<{
    weekday: number;
    is_working: boolean;
    start_time: string | null;
    end_time: string | null;
    break_minutes: number;
  }>;
};

export function enumerateIsoDates(from: string, to: string): string[] {
  const dates: string[] = [];
  let current = from;
  while (current <= to) {
    dates.push(current);
    current = addIsoDays(current, 1);
  }
  return dates;
}

@Injectable()
export class HrWorkdayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: WorkshopSettingsService,
    private readonly scheduleService: HrWorkScheduleService,
  ) {}

  async loadTenantCalendar(tenantId: string): Promise<TenantCalendarData> {
    const settings = await this.settingsService.readSettings(tenantId);
    const holidays = settings.id
      ? await this.prisma.workshopHoliday.findMany({
          where: {
            tenant_id: tenantId,
            site_id: settings.id,
          },
        })
      : [];

    return {
      timezone: settings.timezone,
      openingHours: settings.openingHours,
      holidays,
    };
  }

  async loadSiteCalendars(
    tenantId: string,
    siteIds: string[],
  ): Promise<Map<string, SiteCalendarData>> {
    const uniqueSiteIds = [...new Set(siteIds.filter(Boolean))];
    const calendars = new Map<string, SiteCalendarData>();
    if (uniqueSiteIds.length === 0) {
      return calendars;
    }

    const [openingHours, holidays] = await Promise.all([
      this.prisma.workshopOpeningHour.findMany({
        where: { tenant_id: tenantId, site_id: { in: uniqueSiteIds } },
        orderBy: { weekday: 'asc' },
      }),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: { in: uniqueSiteIds } },
      }),
    ]);

    for (const siteId of uniqueSiteIds) {
      calendars.set(siteId, { openingHours: [], holidays: [] });
    }
    for (const hour of openingHours) {
      calendars.get(hour.site_id)?.openingHours.push(hour);
    }
    for (const holiday of holidays) {
      calendars.get(holiday.site_id)?.holidays.push(holiday);
    }
    return calendars;
  }

  async countChargeableMinutesForTenant(
    tenantId: string,
    employeeId: string,
    from: string,
    to: string,
  ): Promise<{ minutesCharged: number; timezone: string }> {
    const calendar = await this.loadTenantCalendar(tenantId);
    const minutesCharged = await this.countChargeableMinutes(
      tenantId,
      employeeId,
      from,
      to,
      calendar.timezone,
      calendar.openingHours,
      calendar.holidays,
    );
    return { minutesCharged, timezone: calendar.timezone };
  }

  async countChargeableMinutes(
    tenantId: string,
    employeeId: string,
    from: string,
    to: string,
    timezone: string,
    hours: WorkshopOpeningHour[],
    holidays: WorkshopHoliday[],
  ): Promise<number> {
    const { minutes } = await this.countChargeable(
      tenantId,
      employeeId,
      from,
      to,
      timezone,
      hours,
      holidays,
    );
    return minutes;
  }

  /**
   * Chargeable minutes and the number of days that contribute minutes.
   * `missingHolidayYear`: first year of the range for which the site that is
   * charged has no holiday at all.
   */
  async countChargeable(
    tenantId: string,
    employeeId: string,
    from: string,
    to: string,
    timezone: string,
    hours: WorkshopOpeningHour[],
    holidays: WorkshopHoliday[],
  ): Promise<{
    minutes: number;
    workdays: number;
    missingHolidayYear: number | null;
  }> {
    const dates = enumerateIsoDates(from, to);
    if (dates.length === 0) {
      return { minutes: 0, workdays: 0, missingHolidayYear: null };
    }

    const schedules = (await this.prisma.employeeWorkSchedule.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: employeeId,
        effective_from: { lte: this.toDateOnly(dates[dates.length - 1]) },
      },
      include: { days: true },
      orderBy: { effective_from: 'asc' },
    })) as WorkScheduleRow[];

    const siteCalendars = await this.loadSiteCalendars(
      tenantId,
      schedules
        .map((schedule) => schedule.site_id)
        .filter((siteId): siteId is string => Boolean(siteId)),
    );

    return {
      ...this.sumChargeable(dates, schedules, hours, holidays, siteCalendars),
      missingHolidayYear: this.firstYearWithoutHolidays(
        dates,
        schedules,
        holidays,
        siteCalendars,
      ),
    };
  }

  private firstYearWithoutHolidays(
    dates: string[],
    schedules: WorkScheduleRow[],
    holidays: WorkshopHoliday[],
    siteCalendars: ReadonlyMap<string, SiteCalendarData>,
  ): number | null {
    const gap = dates.find((dateStr) => {
      const siteId = this.resolveScheduleForDate(dateStr, schedules)?.site_id;
      const applicable =
        (siteId ? siteCalendars.get(siteId)?.holidays : undefined) ?? holidays;
      return !hasHolidayInYear(parseLocalDate(dateStr).year, applicable);
    });
    return gap ? parseLocalDate(gap).year : null;
  }

  /** One query for the schedules of several employees (no N+1). */
  async loadSchedulesByEmployee(
    tenantId: string,
    employeeIds: string[],
    upTo: string,
  ): Promise<Map<string, WorkScheduleRow[]>> {
    const rows = (await this.prisma.employeeWorkSchedule.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: employeeIds },
        effective_from: { lte: this.toDateOnly(upTo) },
      },
      include: { days: true },
      orderBy: { effective_from: 'asc' },
    })) as Array<WorkScheduleRow & { employee_id: string }>;
    const byEmployee = new Map<string, WorkScheduleRow[]>();
    for (const row of rows) {
      byEmployee.set(row.employee_id, [
        ...(byEmployee.get(row.employee_id) ?? []),
        row,
      ]);
    }
    return byEmployee;
  }

  /** Chargeable minutes for preloaded schedules; throws without a schedule. */
  sumChargeable(
    dates: string[],
    schedules: WorkScheduleRow[],
    hours: WorkshopOpeningHour[],
    holidays: WorkshopHoliday[],
    siteCalendars?: ReadonlyMap<string, SiteCalendarData>,
  ): { minutes: number; workdays: number } {
    let minutes = 0;
    let workdays = 0;
    for (const dateStr of dates) {
      const dayMinutes = this.chargeableMinutesForDate(
        dateStr,
        schedules,
        hours,
        holidays,
        siteCalendars,
      );
      minutes += dayMinutes;
      if (dayMinutes > 0) workdays += 1;
    }
    return { minutes, workdays };
  }

  private chargeableMinutesForDate(
    dateStr: string,
    schedules: WorkScheduleRow[],
    hours: WorkshopOpeningHour[],
    holidays: WorkshopHoliday[],
    siteCalendars?: ReadonlyMap<string, SiteCalendarData>,
  ): number {
    const schedule = this.resolveScheduleForDate(dateStr, schedules);
    if (!schedule) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.NO_WORK_SCHEDULE,
        message: `No work schedule found for employee on ${dateStr}`,
        date: dateStr,
      });
    }

    const { year, month, day } = parseLocalDate(dateStr);
    const weekday = isoWeekdayFromUtcDate(year, month, day);
    const dayRow = schedule.days.find((row) => row.weekday === weekday);
    if (!dayRow) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.NO_WORK_SCHEDULE,
        message: `No work schedule day found for weekday ${weekday}`,
        date: dateStr,
      });
    }
    if (!dayRow.is_working) {
      return 0;
    }

    const siteCalendar = schedule.site_id
      ? siteCalendars?.get(schedule.site_id)
      : undefined;
    if (
      isShopFullyClosed(dateStr, {
        openingHours: siteCalendar ? siteCalendar.openingHours : hours,
        holidays: siteCalendar ? siteCalendar.holidays : holidays,
      })
    ) {
      return 0;
    }

    return expectedMinutesForScheduleDay(dayRow);
  }

  private resolveScheduleForDate(
    dateStr: string,
    schedules: WorkScheduleRow[],
  ) {
    const target = this.toDateOnly(dateStr).getTime();
    let resolved: WorkScheduleRow | undefined;
    for (const schedule of schedules) {
      if (schedule.effective_from.getTime() <= target) {
        resolved = schedule;
      } else {
        break;
      }
    }
    return resolved;
  }

  private toDateOnly(isoDate: string): Date {
    return new Date(`${isoDate}T00:00:00.000Z`);
  }
}
