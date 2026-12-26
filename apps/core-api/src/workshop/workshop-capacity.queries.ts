import {
  EmployeeRole,
  LeaveRequestStatus,
  WorkshopOrderStatus,
  type Prisma,
} from '@prisma/client';
import { FINISHED_CAPACITY_STATUSES } from './workshop-capacity.finished.js';
import {
  worksAtSiteOn,
  type CapacityMechanicInput,
} from './workshop-capacity.mechanics.js';
import { formatUtcDate } from './workshop-planner.time.js';
import type { PlannerRange } from './workshop-planner.window.js';

const ACTIVE_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];
const ON_FLOOR_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

/**
 * Orders whose planned hours count against a day of the range. The tenant and site scope is written at each
 * call site.
 */
export function capacityOrderFilter(
  range: PlannerRange,
  /** Earlier starts are only needed when carried-over work is shown (today in range, or AUT-3826). */
  includesToday: boolean,
  /** Orders finished within the range (`loadCompletionDays`). */
  completedIds: string[],
): Pick<Prisma.WorkshopOrderWhereInput, 'OR'> {
  const { from, to } = range;
  // Multi-day orders that began earlier and still run into the range.
  const runningIntoRange = {
    scheduled_start_at: { lt: from },
    scheduled_end_at: { gt: from },
  };
  return {
    OR: [
      {
        status: { in: ACTIVE_STATUSES },
        OR: [
          {
            scheduled_start_at: includesToday
              ? { lt: to }
              : { gte: from, lt: to },
          },
          runningIntoRange,
          {
            scheduled_start_at: null,
            status: { in: ON_FLOOR_STATUSES },
            car_with_customer_since: null,
          },
        ],
      },
      // AUT-3827: finished work stays on its days; the ids cover walk-ins and overdue orders finished in the
      // range.
      {
        status: { in: FINISHED_CAPACITY_STATUSES },
        OR: [
          { scheduled_start_at: { gte: from, lt: to } },
          runningIntoRange,
          { id: { in: completedIds } },
        ],
      },
    ],
  };
}

export async function loadCapacityMechanics(
  db: Pick<Prisma.TransactionClient, 'employee' | 'leaveRequest'>,
  input: {
    tenantId: string;
    siteId: string;
    dates: string[];
    orderMechanicIds: string[];
  },
): Promise<CapacityMechanicInput[]> {
  const { tenantId, siteId, dates, orderMechanicIds } = input;
  const employees = await db.employee.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        { role: EmployeeRole.MECHANIC, is_active: true },
        { id: { in: orderMechanicIds } },
      ],
    },
    orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      is_active: true,
      role: true,
      workSchedules: {
        where: { tenant_id: tenantId },
        select: {
          effective_from: true,
          site_id: true,
          days: {
            where: { tenant_id: tenantId },
            select: {
              weekday: true,
              is_working: true,
              start_time: true,
              end_time: true,
              break_minutes: true,
            },
          },
        },
      },
    },
  });
  const withSchedules = employees.map((employee) => ({
    id: employee.id,
    name: employee.name,
    isActive: employee.is_active && employee.role === EmployeeRole.MECHANIC,
    schedules: employee.workSchedules.map((schedule) => ({
      effectiveFrom: formatUtcDate(schedule.effective_from),
      siteId: schedule.site_id,
      days: schedule.days,
    })),
  }));
  const shown = withSchedules.filter(
    (mechanic) =>
      orderMechanicIds.includes(mechanic.id) ||
      dates.some((date) => worksAtSiteOn(mechanic.schedules, date, siteId)),
  );
  const leaves = shown.length
    ? await db.leaveRequest.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: { in: shown.map((mechanic) => mechanic.id) },
          status: LeaveRequestStatus.BOOKED,
          start_on: {
            lte: new Date(`${dates[dates.length - 1]}T00:00:00.000Z`),
          },
          end_on: { gte: new Date(`${dates[0]}T00:00:00.000Z`) },
        },
        select: {
          employee_id: true,
          start_on: true,
          end_on: true,
          day_part: true,
        },
      })
    : [];
  return shown.map((mechanic) => ({
    ...mechanic,
    leaves: leaves
      .filter((leave) => leave.employee_id === mechanic.id)
      .map((leave) => ({
        startOn: formatUtcDate(leave.start_on),
        endOn: formatUtcDate(leave.end_on),
        dayPart: leave.day_part,
      })),
  }));
}
