import { AttendanceEventType } from '@prisma/client';
import { HrAttendanceService } from '../../hr/hr-attendance.service.js';
import { HrLeaveService } from '../../hr/hr-leave.service.js';
import { HrWorkScheduleService } from '../../hr/hr-work-schedule.service.js';
import { service, type UiAuditSeedContext } from './ui-audit-context.js';
import {
  seedPunchInstant,
  viennaDate,
  weekdayRange,
} from './ui-audit-dates.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';

type LeaveBookingSpec = {
  key: string;
  employeeId: string;
  /** Day offsets from today (Vienna), see `weekdayRange`. */
  from: number;
  to: number;
  note: string;
  cancel?: boolean;
};

type Punch = {
  type: AttendanceEventType;
  day: number;
  hour: number;
  minute?: number;
};

/** Clock times (yesterday complete, today still clocked in) and leave bookings for the seed staff. */
export async function seedUiAuditHr(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
): Promise<void> {
  const employees = await ctx.prisma.employee.findMany({
    where: { tenant_id: ctx.tenantId, is_active: true },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const marked = await ctx.prisma.attendanceEvent.count({
    where: { tenant_id: ctx.tenantId, note: { startsWith: 'UIA-' } },
  });
  if (marked === 0) {
    await seedClockTimes(ctx, employees);
    ctx.log(`hr: clock times for ${employees.length} employees`);
  }

  await ensureWorkSchedules(ctx, employees);
  const leave = service(ctx, HrLeaveService);
  const bookings: LeaveBookingSpec[] = [
    {
      key: 'UIA-UR-01',
      employeeId: master.mechanicEmployeeId,
      ...weekdayRange(14, 5),
      note: 'Sommerurlaub Kroatien',
    },
    {
      key: 'UIA-UR-02',
      employeeId: master.advisorEmployeeId,
      ...weekdayRange(-21, 3),
      note: 'Zeitausgleich',
    },
    {
      key: 'UIA-UR-03',
      employeeId: master.advisorEmployeeId,
      // Three weekdays: a weekend-only or holiday-only range has no chargeable minutes (AUT-2273).
      ...weekdayRange(30, 3),
      note: 'Hochzeit Schwester',
      cancel: true,
    },
  ];
  let created = 0;
  for (const booking of bookings) {
    const existing = await ctx.prisma.leaveRequest.findFirst({
      where: { tenant_id: ctx.tenantId, note: { startsWith: booking.key } },
      select: { id: true },
    });
    if (existing) continue;
    const request = await leave.createEmployeeLeave({
      employeeId: booking.employeeId,
      startOn: viennaDate(booking.from),
      endOn: viennaDate(booking.to),
      note: `${booking.key} · ${booking.note}`,
    });
    if (booking.cancel) await leave.cancelLeave(request.id);
    created += 1;
  }
  ctx.log(`hr: ${created} leave bookings created`);
}

/** Yesterday complete, today clocked in; today's punch is shifted or omitted so it is never in the future. */
async function seedClockTimes(
  ctx: UiAuditSeedContext,
  employees: { id: string }[],
): Promise<void> {
  const attendance = service(ctx, HrAttendanceService);
  for (const [index, employee] of employees.entries()) {
    const minute = (index * 10) % 60;
    const punches: Punch[] = [
      { type: AttendanceEventType.CLOCK_IN, day: -1, hour: 7, minute },
      { type: AttendanceEventType.CLOCK_OUT, day: -1, hour: 16, minute },
      { type: AttendanceEventType.CLOCK_IN, day: 0, hour: 7, minute },
    ];
    for (const punch of punches) {
      const occurredAt = seedPunchInstant(
        punch.day,
        punch.hour,
        punch.minute ?? 0,
      );
      if (!occurredAt) continue;
      await attendance.punchEmployee({
        employeeId: employee.id,
        type: punch.type,
        occurredAt: occurredAt.toISOString(),
        note: 'UIA-ZE · Demo-Stempelzeit',
      });
    }
  }
}

/** Leave is charged against the work schedule, so every employee gets a Mon–Fri schedule. */
export async function ensureWorkSchedules(
  ctx: UiAuditSeedContext,
  employees: { id: string }[],
  siteId = ctx.sites.main,
  now = new Date(),
) {
  const schedules = service(ctx, HrWorkScheduleService);
  for (const employee of employees) {
    const existing = await ctx.prisma.employeeWorkSchedule.count({
      where: { tenant_id: ctx.tenantId, employee_id: employee.id },
    });
    if (existing > 0) continue;
    await schedules.createForEmployee(employee.id, {
      siteId,
      effectiveFrom: viennaDate(-90, now),
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        isWorking: weekday <= 5,
        startTime: weekday <= 5 ? '07:30' : null,
        endTime: weekday <= 5 ? '16:30' : null,
        breakMinutes: weekday <= 5 ? 30 : 0,
      })),
    });
  }
}
