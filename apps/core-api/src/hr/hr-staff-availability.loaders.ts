import { LeaveRequestStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  formatLocalDate,
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from '../workshop/workshop-planner.time.js';
import type { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import {
  deriveAttendanceState,
  EFFECTIVE_ATTENDANCE_WHERE,
} from './hr-attendance-sequence.js';
import { expectedMinutesForScheduleDay } from './hr-work-schedule.time.js';

export async function loadOnLeaveEmployeeIds(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
  date: string,
): Promise<Set<string>> {
  const target = new Date(`${date}T00:00:00.000Z`);
  const rows = await prisma.leaveRequest.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: { in: employeeIds },
      status: LeaveRequestStatus.BOOKED,
      start_on: { lte: target },
      end_on: { gte: target },
    },
    select: { employee_id: true },
  });
  return new Set(rows.map((row) => row.employee_id));
}

export async function loadPresentNowEmployeeIds(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
): Promise<Set<string>> {
  // One latest effective event per employee instead of the whole history.
  const events = await prisma.attendanceEvent.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: { in: employeeIds },
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    distinct: ['employee_id'],
    orderBy: [
      { employee_id: 'asc' },
      { occurred_at: 'desc' },
      { createdAt: 'desc' },
    ],
    select: {
      employee_id: true,
      type: true,
    },
  });

  const present = new Set<string>();
  for (const event of events) {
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
