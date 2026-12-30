import { type Prisma, WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  PlannerSearchHitDto,
  PlannerSearchResponseDto,
} from './dto/workshop-planner-search.dto.js';
import { workshopOrderSearchBranches } from './workshop-order-list-search.helpers.js';
import { toPlannerCustomer } from './workshop-planner.bookings.js';
import {
  PLANNER_ACTIVE_STATUSES,
  plannerOrderFilter,
} from './workshop-planner.queries.js';
import type { PlannerRange } from './workshop-planner.window.js';

export const PLANNER_SEARCH_UPCOMING_LIMIT = 8;
export const PLANNER_SEARCH_PAST_LIMIT = 5;

const HIT_SELECT = {
  id: true,
  order_number: true,
  status: true,
  bay_id: true,
  scheduled_start_at: true,
  reported_issue: true,
  customer: {
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  },
  vehicle: { select: { make: true, model: true, plate: true } },
} satisfies Prisma.WorkshopOrderSelect;

type HitRow = Prisma.WorkshopOrderGetPayload<{ select: typeof HIT_SELECT }>;

function vehicleFields(vehicle: HitRow['vehicle']) {
  if (!vehicle) return { plate: null, vehicleName: null };
  return {
    plate: vehicle.plate,
    vehicleName: `${vehicle.make} ${vehicle.model}`,
  };
}

function toHit(row: HitRow): PlannerSearchHitDto {
  return {
    orderId: row.id,
    orderNumber: row.order_number,
    // The queries only return orders with a planned start.
    scheduledStartAt: row.scheduled_start_at!.toISOString(),
    customerName: toPlannerCustomer(row.customer)?.displayName ?? null,
    ...vehicleFields(row.vehicle),
    reportedIssue: row.reported_issue?.trim() || null,
    onPlanner:
      row.bay_id !== null && PLANNER_ACTIVE_STATUSES.includes(row.status),
  };
}

/** Everything that has no card in the shown range: other weeks, finished orders and orders without a bay. */
function notShownIn(range: PlannerRange): Prisma.WorkshopOrderWhereInput[] {
  return [
    { bay_id: null },
    { status: { notIn: PLANNER_ACTIVE_STATUSES } },
    { scheduled_start_at: { gte: range.to } },
    { scheduled_end_at: { lte: range.from } },
  ];
}

/** AUT-4142: the planner search over all appointments of the site, not only the loaded week. */
export async function searchPlannerAppointments(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string },
  input: { query: string; range: PlannerRange; now: Date },
): Promise<PlannerSearchResponseDto> {
  const { tenantId, siteId } = scope;
  const { range, now } = input;
  const matches = { OR: workshopOrderSearchBranches(tenantId, input.query) };
  const findHits = (
    startsAt: Prisma.DateTimeFilter,
    order: Prisma.SortOrder,
    limit: number,
  ) =>
    prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: { not: WorkshopOrderStatus.CANCELLED },
        scheduled_start_at: startsAt,
        AND: [matches, { OR: notShownIn(range) }],
      },
      select: HIT_SELECT,
      orderBy: [{ scheduled_start_at: order }, { order_number: order }],
      // One more than listed tells whether the list is complete.
      take: limit + 1,
    });
  const [visible, upcoming, past] = await Promise.all([
    prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...plannerOrderFilter(range, undefined, now),
        AND: [matches],
      },
      select: { id: true },
    }),
    findHits({ gte: now }, 'asc', PLANNER_SEARCH_UPCOMING_LIMIT),
    findHits({ lt: now }, 'desc', PLANNER_SEARCH_PAST_LIMIT),
  ]);
  return {
    visibleOrderIds: visible.map((row) => row.id),
    hits: [
      ...upcoming.slice(0, PLANNER_SEARCH_UPCOMING_LIMIT),
      ...past.slice(0, PLANNER_SEARCH_PAST_LIMIT),
    ].map(toHit),
    hasMore:
      upcoming.length > PLANNER_SEARCH_UPCOMING_LIMIT ||
      past.length > PLANNER_SEARCH_PAST_LIMIT,
  };
}
