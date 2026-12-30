import {
  type BayKind,
  LeaveRequestStatus,
  WorkshopOrderStatus,
  type Prisma,
} from '@prisma/client';
import type { PlannerRange } from './workshop-planner.window.js';

export const PLANNER_ACTIVE_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];
const FLOOR_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

// The tenant and site scope (`tenant_id`, `site_id`) is written at each Prisma call
// site in the service, so it stays visible where the query runs. These builders only
// add the planner's own filters on top of that scope.

/** Active bays, optionally narrowed to one bay and/or one bay kind (AUT-2153). */
export function plannerBayFilter(
  bayId?: string,
  kind?: BayKind | null,
): Pick<Prisma.BayWhereInput, 'is_active' | 'id' | 'kind'> {
  return {
    is_active: true,
    ...(bayId ? { id: bayId } : {}),
    ...(kind ? { kind } : {}),
  };
}

/**
 * Active orders that either overlap the range by their scheduled slot or sit on the
 * floor without a slot (INTAKE / IN_PROGRESS).
 */
export function plannerOrderFilter(
  range: PlannerRange,
  bayId?: string,
  /** Pass "now" to also load floor orders whose planned end has passed; they hold their bay until closing (AUT-2409). */
  overdueAt?: Date,
): Pick<Prisma.WorkshopOrderWhereInput, 'status' | 'bay_id' | 'OR'> {
  return {
    status: { in: PLANNER_ACTIVE_STATUSES },
    bay_id: bayId ? bayId : { not: null },
    OR: [
      ...(overdueAt
        ? [
            {
              scheduled_end_at: { lte: overdueAt },
              status: { in: FLOOR_STATUSES },
              car_with_customer_since: null,
            },
          ]
        : []),
      {
        scheduled_start_at: { lt: range.to },
        scheduled_end_at: { gt: range.from },
      },
      {
        scheduled_start_at: null,
        scheduled_end_at: null,
        status: { in: FLOOR_STATUSES },
        car_with_customer_since: null,
      },
    ],
  };
}

/**
 * Active orders without a bay that still need planning: their slot overlaps the range, or they have no slot at all.
 * Never narrowed by a bay filter (they have no bay), so callers skip it when one bay is requested.
 */
export function plannerUnassignedOrderFilter(
  range: PlannerRange,
): Pick<Prisma.WorkshopOrderWhereInput, 'status' | 'bay_id' | 'OR'> {
  return {
    status: { in: PLANNER_ACTIVE_STATUSES },
    bay_id: null,
    OR: [
      {
        scheduled_start_at: { lt: range.to },
        scheduled_end_at: { gt: range.from },
      },
      { scheduled_start_at: null },
      { scheduled_end_at: null },
    ],
  };
}

/**
 * The unassigned orders of one planner read. Normally the first `limit` of `plannerUnassignedOrderFilter`.
 * The day list (AUT-4145) needs every appointment of the range, so it reads the orders with a slot there, uncapped.
 */
export function plannerUnassignedRead(
  range: PlannerRange,
  options: { allDated: boolean; limit: number },
): {
  filter: Pick<
    Prisma.WorkshopOrderWhereInput,
    'status' | 'bay_id' | 'OR' | 'scheduled_start_at'
  >;
  take: number | undefined;
} {
  const filter = plannerUnassignedOrderFilter(range);
  if (!options.allDated) return { filter, take: options.limit };
  return {
    filter: {
      ...filter,
      scheduled_start_at: { lt: range.to },
      OR: [
        { scheduled_end_at: { gt: range.from } },
        { scheduled_end_at: null, scheduled_start_at: { gte: range.from } },
      ],
    },
    take: undefined,
  };
}

/** Booked leave only, so cancelled leave never shows as away. */
export function plannerLeaveFilter(bounds: {
  fromLocalDate: Date;
  toLocalDate: Date;
}): Pick<Prisma.LeaveRequestWhereInput, 'status' | 'start_on' | 'end_on'> {
  return {
    status: LeaveRequestStatus.BOOKED,
    start_on: { lte: bounds.toLocalDate },
    end_on: { gte: bounds.fromLocalDate },
  };
}
