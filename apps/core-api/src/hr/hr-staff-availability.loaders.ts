import { LeaveDayPart, LeaveRequestStatus } from '@prisma/client';
import { isShopFullyClosed } from '../common/calendar/working-days.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  formatLocalDate,
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from '../workshop/workshop-planner.time.js';
import type { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import { combinedDayPart, type LeaveOnDay } from './hr-attendance-leave.js';
import {
  deriveAttendanceState,
  EFFECTIVE_ATTENDANCE_WHERE,
} from './hr-attendance-sequence.js';
import { expectedMinutesForScheduleDay } from './hr-work-schedule.time.js';

export async function loadLeaveDayParts(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
  date: string,
): Promise<Map<string, LeaveDayPart>> {
  const target = new Date(`${date}T00:00:00.000Z`);
  const rows = await prisma.leaveRequest.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: { in: employeeIds },
      status: LeaveRequestStatus.BOOKED,
      start_on: { lte: target },
      end_on: { gte: target },
    },
    select: { employee_id: true, day_part: true },
  });
  const byEmployee = new Map<string, LeaveOnDay[]>();
  for (const row of rows) {
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push({
      id: row.employee_id,
      dayPart: row.day_part ?? LeaveDayPart.FULL,
    });
    byEmployee.set(row.employee_id, list);
  }
  const result = new Map<string, LeaveDayPart>();
  for (const [employeeId, leaves] of byEmployee) {
    const part = combinedDayPart(leaves);
    if (part) result.set(employeeId, part);
  }
  return result;
}

export async function loadPresentNowEmployeeIds(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
): Promise<Set<string>> {
  const where = {
    tenant_id: tenantId,
    employee_id: { in: employeeIds },
    ...EFFECTIVE_ATTENDANCE_WHERE,
  };
  // Step 1 (aggregated in the database): newest effective occurred_at per
  // employee. Step 2: only the events at exactly that instant, so the
  // history is never transferred.
  const latest = await prisma.attendanceEvent.groupBy({
    by: ['employee_id'],
    where,
    _max: { occurred_at: true },
  });
  const pairs = latest.flatMap((row) =>
    row._max.occurred_at
      ? [{ employee_id: row.employee_id, occurred_at: row._max.occurred_at }]
      : [],
  );
  if (pairs.length === 0) {
    return new Set<string>();
  }
  const candidates = await prisma.attendanceEvent.findMany({
    where: { ...where, OR: pairs },
    orderBy: [{ createdAt: 'desc' }],
    select: { employee_id: true, type: true },
  });
  const events = new Map<string, (typeof candidates)[number]>();
  for (const event of candidates) {
    if (!events.has(event.employee_id)) {
      events.set(event.employee_id, event);
    }
  }

  const present = new Set<string>();
  for (const event of events.values()) {
    const state = deriveAttendanceState(event.type);
    if (state === 'CLOCKED_IN' || state === 'PAUSED' || state === 'AT_DOCTOR') {
      present.add(event.employee_id);
    }
  }
  return present;
}

export async function loadScheduledHoursForDate(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
  date: string,
): Promise<Map<string, string>> {
  const { year, month, day } = parseLocalDate(date);
  const weekday = isoWeekdayFromUtcDate(year, month, day);
  const schedules = await prisma.employeeWorkSchedule.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: { in: employeeIds },
      effective_from: { lte: new Date(`${date}T00:00:00.000Z`) },
    },
    orderBy: { effective_from: 'desc' },
    include: { days: true },
  });

  const latestByEmployee = new Map<string, (typeof schedules)[number]>();
  for (const schedule of schedules) {
    if (!latestByEmployee.has(schedule.employee_id)) {
      latestByEmployee.set(schedule.employee_id, schedule);
    }
  }

  const result = new Map<string, string>();
  for (const employeeId of employeeIds) {
    const dayRow = latestByEmployee
      .get(employeeId)
      ?.days.find((row) => row.weekday === weekday);
    result.set(
      employeeId,
      dayRow?.is_working
        ? (expectedMinutesForScheduleDay(dayRow) / 60).toFixed(2)
        : '0.00',
    );
  }
  return result;
}

export async function resolveStaffAvailabilityDate(
  workshopSettings: WorkshopSettingsService,
  tenantId: string,
  siteId: string,
  date?: string,
): Promise<string> {
  const settings = await workshopSettings.getSettingsForSite(tenantId, siteId);
  const resolved = date ?? formatLocalDate(new Date(), settings.timezone);
  parseLocalDate(resolved);
  return resolved;
}

/** True when the site is closed all day (closed holiday or closed weekday). */
export async function isSiteClosedOnDate(
  prisma: PrismaService,
  workshopSettings: WorkshopSettingsService,
  tenantId: string,
  siteId: string,
  date: string,
): Promise<boolean> {
  const [settings, holidays] = await Promise.all([
    workshopSettings.getSettingsForSite(tenantId, siteId),
    prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    }),
  ]);
  return isShopFullyClosed(date, {
    openingHours: settings.openingHours,
    holidays,
  });
}
