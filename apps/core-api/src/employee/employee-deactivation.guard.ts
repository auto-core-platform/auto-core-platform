import { ConflictException } from '@nestjs/common';
import {
  AttendanceEventType,
  EmployeeRole,
  WorkshopOrderStatus,
} from '@prisma/client';
import { EFFECTIVE_ATTENDANCE_WHERE } from '../hr/hr-attendance-sequence.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const EMPLOYEE_CLOCKED_IN_CODE = 'EMPLOYEE_CLOCKED_IN';
export const EMPLOYEE_LABOR_RUNNING_CODE = 'EMPLOYEE_LABOR_RUNNING';
export const EMPLOYEE_OPEN_ORDERS_DECISION_CODE =
  'EMPLOYEE_OPEN_ORDERS_DECISION_REQUIRED';

/** Orders a mechanic still has to work on: handed over on deactivation and role change. */
export const OPEN_ORDER_STATUSES = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
] as const;

export function leavesMechanicRole(
  from: EmployeeRole,
  to: EmployeeRole | undefined,
): boolean {
  return from === EmployeeRole.MECHANIC && !!to && to !== from;
}

/**
 * AUT-3050: leaving the mechanic role takes the person off the board. Running labor time
 * must be stopped first, and open orders need the same decision as on deactivation
 * (hand over, or `null` to clear the assignment).
 */
export async function assertCanLeaveMechanicRole(
  prisma: PrismaService,
  tenantId: string,
  employee: { id: string; name: string },
  reassignOpenOrdersTo: string | null | undefined,
): Promise<void> {
  const [openLabor, openOrders] = await Promise.all([
    prisma.laborEntry.count({
      where: { tenant_id: tenantId, employee_id: employee.id, ended_at: null },
    }),
    // site-scope-exempt: orders of every site and without a site count
    prisma.workshopOrder.count({
      where: {
        tenant_id: tenantId,
        mechanic_id: employee.id,
        status: { in: [...OPEN_ORDER_STATUSES] },
      },
    }),
  ]);
  if (openLabor > 0) {
    throw new ConflictException({
      code: EMPLOYEE_LABOR_RUNNING_CODE,
      message: 'Arbeitszeit läuft, bitte zuerst stoppen',
      employeeName: employee.name,
    });
  }
  if (openOrders > 0 && reassignOpenOrdersTo === undefined) {
    throw new ConflictException({
      code: EMPLOYEE_OPEN_ORDERS_DECISION_CODE,
      message: 'Offene Aufträge: bitte übergeben oder Zuordnung entfernen',
      employeeName: employee.name,
      count: String(openOrders),
    });
  }
}

/**
 * AUT-2590: an employee can only be deactivated once the shift is over
 * (last effective attendance event is CLOCK_OUT, or none) and no labor entry is open.
 * Otherwise nobody could see or close the shift afterwards without reactivating.
 */
export async function assertCanDeactivate(
  prisma: PrismaService,
  tenantId: string,
  employee: { id: string; name: string },
): Promise<void> {
  const [latest, openLabor] = await Promise.all([
    prisma.attendanceEvent.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: employee.id,
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      select: { type: true },
    }),
    prisma.laborEntry.count({
      where: { tenant_id: tenantId, employee_id: employee.id, ended_at: null },
    }),
  ]);
  const clockedIn = latest && latest.type !== AttendanceEventType.CLOCK_OUT;
  if (clockedIn || openLabor > 0) {
    throw new ConflictException({
      code: EMPLOYEE_CLOCKED_IN_CODE,
      message: 'Mitarbeiter ist eingestempelt, bitte zuerst ausstempeln',
      employeeName: employee.name,
    });
  }
}
