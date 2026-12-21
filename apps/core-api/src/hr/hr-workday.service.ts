import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { WorkshopHoliday, WorkshopOpeningHour } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { isShopFullyClosed } from '../common/calendar/working-days.js';
import {
  addIsoDays,
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from '../workshop/workshop-planner.time.js';
import { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import { expectedMinutesForScheduleDay } from './hr-work-schedule.time.js';
import { HrWorkScheduleService } from './hr-work-schedule.service.js';
import { LEAVE_ERROR_CODES } from './hr-leave.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';

export interface TenantCalendarData {
  timezone: string;
  openingHours: WorkshopOpeningHour[];
  openingHoursBySite?: Map<string, WorkshopOpeningHour[]>;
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

export function groupOpeningHoursBySite(
  rows: WorkshopOpeningHour[],
): Map<string, WorkshopOpeningHour[]> {
  const bySite = new Map<string, WorkshopOpeningHour[]>();
  for (const row of rows) {
    const list = bySite.get(row.site_id);
    if (list) {
      list.push(row);
    } else {
      bySite.set(row.site_id, [row]);
    }
  }
  return bySite;
}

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
    @Optional() private readonly siteContext?: SiteContextService,
  ) {}

  async loadTenantCalendar(tenantId: string): Promise<TenantCalendarData> {
    const authorizedSiteIds = this.siteContext
      ? await this.siteContext.listAuthorizedSiteIds()
      : [];
    const [settings, siteOpeningHours, holidays] = await Promise.all([
      this.settingsService.getOrCreateSettings(tenantId),
      this.prisma.workshopOpeningHour?.findMany
        ? this.prisma.workshopOpeningHour.findMany({
            where: {
              tenant_id: tenantId,
              site_id: { in: authorizedSiteIds },
            },
          })
        : Promise.resolve([]),
      this.prisma.workshopHoliday.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: authorizedSiteIds },
        },
      }),
    ]);

    return {
      timezone: settings.timezone,
      openingHours: settings.openingHours,
      openingHoursBySite: groupOpeningHoursBySite(siteOpeningHours),
      holidays,
    };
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
      calendar.openingHoursBySite,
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
    openingHoursBySite?: Map<string, WorkshopOpeningHour[]>,
  ): Promise<number> {
    const { minutes } = await this.countChargeable(
      tenantId,
      employeeId,
      from,
      to,
      timezone,
      hours,
      holidays,
      openingHoursBySite,
    );
    return minutes;
  }

  /** Chargeable minutes and the number of days that contribute minutes. */
  async countChargeable(
    tenantId: string,
    employeeId: string,
    from: string,
    to: string,
    timezone: string,
    hours: WorkshopOpeningHour[],
    holidays: WorkshopHoliday[],
    openingHoursBySite?: Map<string, WorkshopOpeningHour[]>,
  ): Promise<{ minutes: number; workdays: number }> {
    const dates = enumerateIsoDates(from, to);
    if (dates.length === 0) {
      return { minutes: 0, workdays: 0 };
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

    const resolvedHoursBySite =
      openingHoursBySite ??
      (await this.loadOpeningHoursForSchedules(tenantId, schedules));

    return this.sumChargeable(
      dates,
      schedules,
      hours,
      holidays,
      resolvedHoursBySite,
    );
  }

  private async loadOpeningHoursForSchedules(
    tenantId: string,
    schedules: WorkScheduleRow[],
  ): Promise<Map<string, WorkshopOpeningHour[]> | undefined> {
    const siteIds = [
      ...new Set(
        schedules
          .map((s) => s.site_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (siteIds.length === 0 || !this.prisma.workshopOpeningHour?.findMany) {
      return undefined;
    }
    const rows = await this.prisma.workshopOpeningHour.findMany({
      where: { tenant_id: tenantId, site_id: { in: siteIds } },
    });
    return groupOpeningHoursBySite(rows);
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
    openingHoursBySite?: Map<string, WorkshopOpeningHour[]>,
  ): { minutes: number; workdays: number } {
    let minutes = 0;
    let workdays = 0;
    for (const dateStr of dates) {
      const dayMinutes = this.chargeableMinutesForDate(
        dateStr,
        schedules,
        hours,
        holidays,
        openingHoursBySite,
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
    openingHoursBySite?: Map<string, WorkshopOpeningHour[]>,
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

    const siteHours = schedule.site_id
      ? openingHoursBySite?.get(schedule.site_id)
      : undefined;
    const effectiveHours =
      siteHours && siteHours.length > 0 ? siteHours : hours;
    if (
      isShopFullyClosed(dateStr, { openingHours: effectiveHours, holidays })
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
