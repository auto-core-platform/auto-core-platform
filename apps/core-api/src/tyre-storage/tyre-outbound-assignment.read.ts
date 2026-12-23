import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { addIsoDays } from '../workshop/workshop-planner.time.js';
import type {
  TyreOutboundAssignmentStateDto,
  TyreOutboundPickableItemDto,
  TyreOutboundSetDto,
} from './dto/tyre-outbound-assignment.dto.js';
import {
  classifyOutboundAssignment,
  isOutboundPickable,
  OUTBOUND_LIVE_ORDER_STATUSES,
  OUTBOUND_PICKABLE_ORDER_STATUSES,
} from './tyre-outbound-assignment.rules.js';
import { localMidnightUtc } from './tyre-prepare-list.read.js';

type Reader = Pick<PrismaService, 'tyreSetOutboundAssignment' | 'tyreSetEvent'>;
type Scope = { tenantId: string; siteId: string };

const SET_SELECT = {
  id: true,
  number: true,
  label: true,
  status: true,
  bin_label: true,
  location: { select: { code: true } },
} satisfies Prisma.TyreSetSelect;

const ASSIGNMENT_SELECT = {
  id: true,
  tyre_set_id: true,
  tyre_set: { select: SET_SELECT },
  workshop_order: {
    select: {
      id: true,
      order_number: true,
      status: true,
      scheduled_start_at: true,
      vehicle: { select: { plate: true } },
    },
  },
} satisfies Prisma.TyreSetOutboundAssignmentSelect;

type AssignmentRow = Prisma.TyreSetOutboundAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;

function toSetDto(set: AssignmentRow['tyre_set']): TyreOutboundSetDto {
  return {
    tyreSetId: set.id,
    number: set.number,
    label: set.label,
    status: set.status,
    locationCode: set.location?.code ?? null,
    binLabel: set.bin_label,
  };
}

/** Other live orders that hold an open assignment for any of `setIds`, keyed by set. */
export async function loadCompetitors(
  prisma: Reader,
  scope: Scope,
  setIds: string[],
): Promise<
  Map<string, Array<{ id: string; orderNumber: string; assignmentId: string }>>
> {
  const rows = await prisma.tyreSetOutboundAssignment.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      tyre_set_id: { in: setIds },
      released_at: null,
      workshop_order: { status: { in: [...OUTBOUND_LIVE_ORDER_STATUSES] } },
    },
    select: {
      id: true,
      tyre_set_id: true,
      workshop_order: { select: { id: true, order_number: true } },
    },
    orderBy: [{ id: 'asc' }],
  });
  const bySet = new Map<
    string,
    Array<{ id: string; orderNumber: string; assignmentId: string }>
  >();
  for (const row of rows) {
    const list = bySet.get(row.tyre_set_id) ?? [];
    list.push({
      id: row.workshop_order.id,
      orderNumber: row.workshop_order.order_number,
      assignmentId: row.id,
    });
    bySet.set(row.tyre_set_id, list);
  }
  return bySet;
}

/**
 * Order of the set's newest status-changing event, only when that event is a CHECK_OUT (null: otherwise, or booked
 * without an order). A later CHECK_IN or DISPOSED therefore never counts as fulfilled.
 */
async function lastCheckOutOrderId(
  prisma: Reader,
  scope: Scope,
  tyreSetId: string,
): Promise<string | null> {
  const event = await prisma.tyreSetEvent.findFirst({
    where: {
      tenant_id: scope.tenantId,
      tyre_set_id: tyreSetId,
      event_type: { notIn: ['INSPECTED', 'OWNER_CHANGED'] },
    },
    orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
    select: { event_type: true, workshop_order_id: true },
  });
  return event?.event_type === 'CHECK_OUT' ? event.workshop_order_id : null;
}

/** State of the (single) open assignment of one order; `NONE` when it has none. */
export async function loadOutboundAssignmentState(
  prisma: Reader,
  scope: Scope,
  workshopOrderId: string,
): Promise<TyreOutboundAssignmentStateDto> {
  const row = await prisma.tyreSetOutboundAssignment.findFirst({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      workshop_order_id: workshopOrderId,
      released_at: null,
    },
    select: ASSIGNMENT_SELECT,
  });
  if (!row) {
    return {
      workshopOrderId,
      state: 'NONE',
      pickable: false,
      set: null,
      competingOrders: [],
    };
  }
  const competitors = (
    (await loadCompetitors(prisma, scope, [row.tyre_set_id])).get(
      row.tyre_set_id,
    ) ?? []
  ).filter((other) => other.id !== workshopOrderId);
  const state = classifyOutboundAssignment({
    setStatus: row.tyre_set.status,
    competingOrders: competitors.length,
    checkedOutForThisOrder:
      row.tyre_set.status !== 'IN_STORAGE' &&
      (await lastCheckOutOrderId(prisma, scope, row.tyre_set_id)) ===
        workshopOrderId,
  });
  return {
    workshopOrderId,
    state,
    pickable: isOutboundPickable({
      state,
      orderStatus: row.workshop_order.status,
      scheduledStartAt: row.workshop_order.scheduled_start_at,
    }),
    set: toSetDto(row.tyre_set),
    competingOrders:
      state === 'CONFLICT'
        ? competitors.map((other) => ({
            workshopOrderId: other.id,
            orderNumber: other.orderNumber,
          }))
        : [],
  };
}

/**
 * Source of the picking list: explicit, unambiguous assignments on booked orders whose appointment falls on
 * `date` (calendar day of the site time zone). Season matches, general appointments and conflicts never appear.
 */
export async function loadPickableOutboundAssignments(
  prisma: Reader,
  scope: Scope,
  window: { date: string; timeZone: string },
): Promise<TyreOutboundPickableItemDto[]> {
  const rows = await prisma.tyreSetOutboundAssignment.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      released_at: null,
      tyre_set: { status: 'IN_STORAGE' },
      workshop_order: {
        status: { in: [...OUTBOUND_PICKABLE_ORDER_STATUSES] },
        scheduled_start_at: {
          gte: localMidnightUtc(window.timeZone, window.date),
          lt: localMidnightUtc(window.timeZone, addIsoDays(window.date, 1)),
        },
      },
    },
    select: ASSIGNMENT_SELECT,
  });
  if (rows.length === 0) return [];
  const competitors = await loadCompetitors(prisma, scope, [
    ...new Set(rows.map((row) => row.tyre_set_id)),
  ]);
  return rows
    .filter((row) => (competitors.get(row.tyre_set_id) ?? []).length <= 1)
    .map((row) => ({
      assignmentId: row.id,
      workshopOrderId: row.workshop_order.id,
      orderNumber: row.workshop_order.order_number,
      scheduledStartAt: (
        row.workshop_order.scheduled_start_at as Date
      ).toISOString(),
      plate: row.workshop_order.vehicle.plate ?? null,
      set: toSetDto(row.tyre_set),
    }))
    .sort(compareItems);
}

function compareItems(
  a: TyreOutboundPickableItemDto,
  b: TyreOutboundPickableItemDto,
): number {
  return (
    (a.set.locationCode ?? '').localeCompare(b.set.locationCode ?? '') ||
    (a.set.binLabel ?? '').localeCompare(b.set.binLabel ?? '') ||
    a.scheduledStartAt.localeCompare(b.scheduledStartAt) ||
    a.assignmentId.localeCompare(b.assignmentId)
  );
}
