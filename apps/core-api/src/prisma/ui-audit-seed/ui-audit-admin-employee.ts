import { AttendanceEventType, EmployeeRole } from '@prisma/client';
import { HrAttendanceService } from '../../hr/hr-attendance.service.js';
import { HrLeaveService } from '../../hr/hr-leave.service.js';
import { SystemPrismaService } from '../system-prisma.service.js';
import {
  loadActor,
  service,
  UI_AUDIT_ADMIN_EMAIL,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { seedPunchInstant, viennaDate } from './ui-audit-dates.js';
import { ensureWorkSchedules } from './ui-audit-hr.js';

/**
 * AUT-1272: the admin login's own employee record, so that "Mein Urlaub" and the own clock
 * in /hr work for `testauto@auto.core.at` (`/api/hr/me` resolves through `Employee.user_id`).
 * The enum has no manager role; the workshop manager is booked as service advisor.
 */
export const UI_AUDIT_ADMIN_EMPLOYEE = {
  name: 'Thomas Brunner',
  role: EmployeeRole.SERVICE_ADVISOR,
  hiredOn: new Date('2016-04-01T00:00:00.000Z'),
  allowanceMinutes: 25 * 8 * 60,
  carryoverMinutes: 3 * 8 * 60,
} as const;

const CLOCK_NOTE = 'UIA-ZE-ADM · Demo-Stempelzeit Werkstattleitung';

type Punch = {
  type: AttendanceEventType;
  day: number;
  hour: number;
  minute: number;
};

/** Two days back complete, yesterday with a lunch break, today still clocked in. */
export function adminPunchPlan(): Punch[] {
  const { CLOCK_IN, CLOCK_OUT, PAUSE } = AttendanceEventType;
  return [
    { type: CLOCK_IN, day: -2, hour: 7, minute: 15 },
    { type: CLOCK_OUT, day: -2, hour: 16, minute: 45 },
    { type: CLOCK_IN, day: -1, hour: 7, minute: 20 },
    { type: PAUSE, day: -1, hour: 12, minute: 0 },
    { type: CLOCK_IN, day: -1, hour: 12, minute: 30 },
    { type: CLOCK_OUT, day: -1, hour: 17, minute: 0 },
    { type: CLOCK_IN, day: 0, hour: 7, minute: 30 },
  ];
}

/**
 * Creates (once) the employee linked to the admin user, its work schedule, the leave entitlement
 * for the current year and a few clock times. Runs after `seedUiAuditHr`, so the team clock times
 * of the HR seed never include this employee; it is punched here only while it has no clock event.
 */
export async function seedUiAuditAdminEmployee(
  ctx: UiAuditSeedContext,
  now = new Date(),
): Promise<string> {
  const admin = await loadActor(
    service(ctx, SystemPrismaService),
    ctx.tenantId,
    UI_AUDIT_ADMIN_EMAIL,
  );
  const employeeId = await ensureAdminEmployee(ctx, admin.userId);
  await ensureWorkSchedules(ctx, [{ id: employeeId }]);

  const year = Number(viennaDate(0, now).slice(0, 4));
  const balance = await ctx.prisma.employeeLeaveBalance.findFirst({
    where: { tenant_id: ctx.tenantId, employee_id: employeeId, year },
    select: { id: true },
  });
  if (!balance) {
    await service(ctx, HrLeaveService).patchLeaveBalance(employeeId, {
      year,
      allowanceMinutes: UI_AUDIT_ADMIN_EMPLOYEE.allowanceMinutes,
      carryoverMinutes: UI_AUDIT_ADMIN_EMPLOYEE.carryoverMinutes,
    });
  }

  const clockEvents = await ctx.prisma.attendanceEvent.count({
    where: { tenant_id: ctx.tenantId, employee_id: employeeId },
  });
  if (clockEvents === 0) {
    const attendance = service(ctx, HrAttendanceService);
    for (const punch of adminPunchPlan()) {
      const occurredAt = seedPunchInstant(
        punch.day,
        punch.hour,
        punch.minute,
        now,
      );
      if (!occurredAt) continue;
      await attendance.punchEmployee({
        employeeId,
        type: punch.type,
        occurredAt: occurredAt.toISOString(),
        note: CLOCK_NOTE,
      });
    }
  }
  ctx.log(
    `hr: admin employee ${UI_AUDIT_ADMIN_EMPLOYEE.name}` +
      `${balance ? '' : ', leave entitlement'}${clockEvents === 0 ? ', clock times' : ''}`,
  );
  return employeeId;
}

async function ensureAdminEmployee(
  ctx: UiAuditSeedContext,
  userId: string,
): Promise<string> {
  const existing = await ctx.prisma.employee.findFirst({
    where: { tenant_id: ctx.tenantId, user_id: userId },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await ctx.prisma.employee.create({
    data: {
      tenant_id: ctx.tenantId,
      user_id: userId,
      name: UI_AUDIT_ADMIN_EMPLOYEE.name,
      role: UI_AUDIT_ADMIN_EMPLOYEE.role,
      hired_on: UI_AUDIT_ADMIN_EMPLOYEE.hiredOn,
      annual_leave_minutes: UI_AUDIT_ADMIN_EMPLOYEE.allowanceMinutes,
    },
    select: { id: true },
  });
  return created.id;
}
