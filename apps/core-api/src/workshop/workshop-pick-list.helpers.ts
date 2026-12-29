import {
  PartsReservationStatus,
  Prisma,
  WorkshopOrderPriority,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildLineReservationsInclude,
  buildWorkshopOrderFindAllWhere,
  buildWorkshopOrderOrderBy,
  ORDER_WITH_RELATIONS,
  resolveFindAllPagination,
} from './workshop-intake-query.helpers.js';
import {
  normalizeWorkshopOrder,
  type WorkshopOrderWithRelations,
} from './workshop-order.helpers.js';
import { OPEN_FREE_PART_LINE_WHERE } from './workshop-free-part-lines.js';
import {
  loadPickApprovals,
  type PickApproval,
} from './workshop-pick-approval.js';
import {
  PICK_WRITE_ORDER_STATUSES,
  pickStageOfRow,
  pickableStatusWhere,
  resolvePickWindow,
  returnOrderWhere,
  type PickListWhen,
  type PickWindow,
} from './workshop-pick-window.js';

/** Lines already staged, issued or cancelled need no further picking (AUT-2042). */
const CLOSED_PART_STATUSES = ['STAGED', 'CONSUMED', 'CANCELLED'] as const;

export interface PickListParams {
  search?: string;
  page?: number;
  pageSize?: number;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  /** Comma-separated facet: `open` (no line staged yet) and/or `partial` (some lines staged). */
  pickState?: string;
  /** Day filter (AUT-4079): `today`, `tomorrow` (next working day) or `all` (default). */
  when?: PickListWhen;
  /** AUT-3875: `waiting` keeps only orders whose estimate (KVA) is not approved yet. */
  approval?: 'waiting';
  /** AUT-4087: comma-separated facet of `URGENT`, `HIGH`, `NORMAL` (includes unset). */
  priority?: string;
}

/** A PART line from the catalog with quantity left to pick. Free-text lines cannot be picked (AUT-988). */
const OPEN_PICK_LINE_WHERE: Prisma.WorkshopTaskLineItemWhereInput = {
  type: 'PART',
  catalog_item_id: { not: null },
  quantity: { gt: 0 },
  OR: [
    { part_execution_status: null },
    { part_execution_status: { notIn: [...CLOSED_PART_STATUSES] } },
  ],
};

/** Lines the queue shows as still to do: catalog lines to pick and free-text parts without an article (AUT-4089). */
const OPEN_QUEUE_LINE_WHERE: Prisma.WorkshopTaskLineItemWhereInput = {
  OR: [OPEN_PICK_LINE_WHERE, OPEN_FREE_PART_LINE_WHERE],
};

/** A catalog PART line that is already staged or issued. */
const STAGED_PICK_LINE_WHERE: Prisma.WorkshopTaskLineItemWhereInput = {
  type: 'PART',
  catalog_item_id: { not: null },
  quantity: { gt: 0 },
  part_execution_status: { in: ['STAGED', 'CONSUMED'] },
};

/**
 * AUT-4093: a line with something in the box, although it is not fully staged yet. Same quantities as `pickedQty`
 * in the answer, so the filter and the row agree.
 */
function begunPickLineWhere(
  tenantId: string,
): Prisma.WorkshopTaskLineItemWhereInput {
  return {
    ...OPEN_PICK_LINE_WHERE,
    parts_reservations: {
      some: {
        tenant_id: tenantId,
        status: { not: PartsReservationStatus.CANCELLED },
        OR: [{ quantity_staged: { gt: 0 } }, { quantity_consumed: { gt: 0 } }],
      },
    },
  };
}

/** Orders with at least one line staged, issued or begun ("Teilweise"). */
function partlyPickedWhere(tenantId: string): Prisma.WorkshopOrderWhereInput {
  return {
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: {
          some: {
            tenant_id: tenantId,
            OR: [STAGED_PICK_LINE_WHERE, begunPickLineWhere(tenantId)],
          },
        },
      },
    },
  };
}

/** AUT-2043: `partial` = something in the box, `open` = nothing yet; both or none keeps every order. */
function pickStateWhere(
  tenantId: string,
  pickState?: string,
): Prisma.WorkshopOrderWhereInput {
  const states = new Set((pickState ?? '').split(',').filter(Boolean));
  if (states.size !== 1) {
    return {};
  }
  const partlyPicked = partlyPickedWhere(tenantId);
  return states.has('partial') ? partlyPicked : { NOT: partlyPicked };
}

/** AUT-4087: an order without a priority counts as normal; none or all selected keeps every order. */
function priorityWhere(priority?: string): Prisma.WorkshopOrderWhereInput {
  const known = Object.values(WorkshopOrderPriority);
  const wanted = new Set((priority ?? '').split(','));
  const selected = known.filter((value) => wanted.has(value));
  if (selected.length === 0 || selected.length === known.length) return {};
  const inSelection: Prisma.WorkshopOrderWhereInput = {
    priority: { in: selected },
  };
  return selected.includes(WorkshopOrderPriority.NORMAL)
    ? { OR: [inSelection, { priority: null }] }
    : inSelection;
}

function idsWithApproval(
  approvals: ReadonlyMap<string, PickApproval>,
  wanted: PickApproval,
): string[] {
  return [...approvals].flatMap(([id, state]) =>
    state === wanted ? [id] : [],
  );
}

/**
 * AUT-3875: declined estimates are never pickable. Orders waiting for approval are not due: the day filters
 * leave them out, unless the user asks for exactly them.
 */
function approvalPickableWhere(
  approvals: ReadonlyMap<string, PickApproval>,
  { when = 'all', approval }: Pick<PickListParams, 'when' | 'approval'>,
): Prisma.WorkshopOrderWhereInput {
  const hidden = idsWithApproval(approvals, 'DECLINED');
  if (when !== 'all' && approval !== 'waiting') {
    hidden.push(...idsWithApproval(approvals, 'WAITING'));
  }
  return hidden.length > 0 ? { id: { notIn: hidden } } : {};
}

/** AUT-3875: parts staged for a declined estimate, picked or received for a purchase order, have to go back. */
function declinedReturnWhere(
  tenantId: string,
  declinedIds: string[],
): Prisma.WorkshopOrderWhereInput {
  return {
    id: { in: declinedIds },
    status: { in: PICK_WRITE_ORDER_STATUSES },
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: {
          some: {
            tenant_id: tenantId,
            parts_reservations: {
              some: {
                tenant_id: tenantId,
                quantity_staged: { gt: 0 },
              },
            },
          },
        },
      },
    },
  };
}

/** Pickable rows (open catalog lines) plus, except for "tomorrow", the boxes to put back (AUT-4079). */
function queueRowsWhere(
  tenantId: string,
  window: PickWindow,
  params: Pick<PickListParams, 'when' | 'approval'>,
  approvals: ReadonlyMap<string, PickApproval>,
): Prisma.WorkshopOrderWhereInput {
  const { when = 'all' } = params;
  const pickable: Prisma.WorkshopOrderWhereInput = {
    ...approvalPickableWhere(approvals, params),
    ...pickableStatusWhere(window, when),
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: {
          some: { tenant_id: tenantId, ...OPEN_QUEUE_LINE_WHERE },
        },
      },
    },
  };
  if (when === 'tomorrow') return pickable;
  const rows = [pickable, returnOrderWhere(tenantId, window)];
  const declinedIds = idsWithApproval(approvals, 'DECLINED');
  if (declinedIds.length > 0) {
    rows.push(declinedReturnWhere(tenantId, declinedIds));
  }
  return { OR: rows };
}

export function buildPickListWhere(
  tenantId: string,
  siteId: string,
  window: PickWindow,
  params: Pick<
    PickListParams,
    'search' | 'pickState' | 'when' | 'approval' | 'priority'
  > = {},
  approvals: ReadonlyMap<string, PickApproval> = new Map(),
): Prisma.WorkshopOrderWhereInput {
  const conditions = [
    queueRowsWhere(tenantId, window, params, approvals),
    pickStateWhere(tenantId, params.pickState),
    priorityWhere(params.priority),
    params.approval === 'waiting'
      ? { id: { in: idsWithApproval(approvals, 'WAITING') } }
      : {},
  ];
  return {
    ...buildWorkshopOrderFindAllWhere(tenantId, siteId, params.search),
    AND: conditions.filter((condition) => Object.keys(condition).length > 0),
  };
}

/** The pick queue shows open lines per order; sorting by it needs the lines, so it ranks in memory. */
function buildPickListInclude(tenantId: string) {
  return {
    ...ORDER_WITH_RELATIONS,
    tasks: {
      include: {
        line_items: {
          ...ORDER_WITH_RELATIONS.tasks.include.line_items,
          include: {
            // AUT-4076: the queue shows "2 von 3" from `pickedQty`; one batched query per page.
            parts_reservations: buildLineReservationsInclude(tenantId),
          },
        },
      },
    },
    mechanic: { select: { name: true } },
  } as const;
}

const AGGREGATE_SORT_FIELDS = new Set(['partLines', 'pickProgress']);

type PickListOrder = WorkshopOrderWithRelations & {
  mechanic: { name: string } | null;
};

type OrderBy = Prisma.WorkshopOrderOrderByWithRelationInput;

/** AUT-4087 base order behind the urgent ones: earliest start (no start last), then oldest first. */
function urgencyOrderBy(direction: 'asc' | 'desc'): OrderBy[] {
  return [
    { scheduled_start_at: { sort: direction, nulls: 'last' } },
    { createdAt: direction },
    { id: 'asc' },
  ];
}

/** Explicit column sorts; everything else (default, `neededFrom`) puts urgent orders first. */
const COLUMN_SORT_FIELDS = new Set([
  'mechanic',
  'plate',
  'openedAt',
  'createdAt',
  'orderNo',
  'order_number',
  'customer',
  'vehicle',
  'status',
]);

export function buildPickListOrderBy(
  sortField?: string,
  sortDirection: 'asc' | 'desc' = 'asc',
): OrderBy[] {
  switch (sortField) {
    case 'neededFrom':
      return urgencyOrderBy(sortDirection);
    case 'mechanic':
      return [{ mechanic: { name: sortDirection } }, { id: 'asc' }];
    case 'plate':
      return [{ vehicle: { plate: sortDirection } }, { id: 'asc' }];
    case 'openedAt':
    case 'createdAt':
      return [{ createdAt: sortDirection }, { id: 'asc' }];
    case 'orderNo':
    case 'order_number':
    case 'customer':
    case 'vehicle':
    case 'status':
      return buildWorkshopOrderOrderBy(sortField, sortDirection);
    default:
      return urgencyOrderBy('asc');
  }
}

/**
 * partLines / pickProgress are derived values: rank the (small) pick-eligible set with narrow queries. Among equal
 * open line counts, a partly picked order has less left to do (AUT-4093).
 */
async function pageIdsByAggregate(
  prisma: PrismaService,
  where: Prisma.WorkshopOrderWhereInput,
  tenantId: string,
  siteId: string,
  params: PickListParams,
  skip: number,
  take: number,
) {
  const partlyPicked = await prisma.workshopOrder.findMany({
    where: {
      AND: [where, partlyPickedWhere(tenantId)],
      tenant_id: tenantId,
      site_id: siteId,
    },
    select: { id: true },
  });
  const partlyPickedIds = new Set(partlyPicked.map((row) => row.id));
  const rows = await prisma.workshopOrder.findMany({
    where: { ...where, tenant_id: tenantId, site_id: siteId },
    select: {
      id: true,
      createdAt: true,
      tasks: {
        where: { tenant_id: tenantId },
        select: {
          line_items: {
            where: { tenant_id: tenantId, ...OPEN_QUEUE_LINE_WHERE },
            select: { id: true },
          },
        },
      },
    },
  });
  const direction = params.sortDirection === 'asc' ? 1 : -1;
  const ranked = rows.map((row) => {
    const lines = row.tasks.flatMap((task) => task.line_items);
    return {
      id: row.id,
      createdAt: row.createdAt.getTime(),
      metric: lines.length - (partlyPickedIds.has(row.id) ? 0.5 : 0),
    };
  });
  ranked.sort(
    (left, right) =>
      direction * (left.metric - right.metric) ||
      right.createdAt - left.createdAt ||
      left.id.localeCompare(right.id),
  );
  return {
    total: ranked.length,
    ids: ranked.slice(skip, skip + take).map((row) => row.id),
  };
}

/**
 * AUT-4087: `orderBy` cannot rank one enum value first while treating NORMAL and unset alike, so the (small)
 * pick-eligible set is read in one narrow sorted query and the urgent orders are moved to the front.
 */
async function pageIdsByUrgency(
  prisma: PrismaService,
  where: Prisma.WorkshopOrderWhereInput,
  tenantId: string,
  siteId: string,
  params: PickListParams,
  skip: number,
  take: number,
) {
  const rows = await prisma.workshopOrder.findMany({
    where: { ...where, tenant_id: tenantId, site_id: siteId },
    select: { id: true, priority: true },
    // `sortDirection` belongs to `neededFrom`; without a sort field the order is always ascending.
    orderBy: buildPickListOrderBy(params.sortField, params.sortDirection),
  });
  const isUrgent = (row: (typeof rows)[number]) =>
    row.priority === WorkshopOrderPriority.URGENT;
  const ids = [
    ...rows.filter(isUrgent),
    ...rows.filter((row) => !isUrgent(row)),
  ].map((row) => row.id);
  return { total: ids.length, ids: ids.slice(skip, skip + take) };
}

/** Pager for the sorts the database cannot page itself; `null` = plain `orderBy` paging. */
function rankedPager(sortField?: string) {
  if (sortField && AGGREGATE_SORT_FIELDS.has(sortField)) {
    return pageIdsByAggregate;
  }
  return sortField && COLUMN_SORT_FIELDS.has(sortField)
    ? null
    : pageIdsByUrgency;
}

/** One request per list page: tenant + site scoped, filtered, sorted and paged in the database. */
export async function executePickList(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  params: PickListParams,
) {
  const { page, pageSize, skip } = resolveFindAllPagination(
    params.page,
    params.pageSize,
  );
  const [window, approvals] = await Promise.all([
    resolvePickWindow(prisma, tenantId, siteId),
    loadPickApprovals(prisma, tenantId, siteId),
  ]);
  const where = buildPickListWhere(tenantId, siteId, window, params, approvals);

  let orders: PickListOrder[];
  let total: number;
  const pageIds = rankedPager(params.sortField);
  if (pageIds) {
    const ranked = await pageIds(
      prisma,
      where,
      tenantId,
      siteId,
      params,
      skip,
      pageSize,
    );
    const loaded = await prisma.workshopOrder.findMany({
      where: { tenant_id: tenantId, site_id: siteId, id: { in: ranked.ids } },
      include: buildPickListInclude(tenantId),
    });
    const byId = new Map(loaded.map((order) => [order.id, order]));
    orders = ranked.ids.flatMap((id) => byId.get(id) ?? []);
    total = ranked.total;
  } else {
    const [data, count] = await Promise.all([
      prisma.workshopOrder.findMany({
        where: { ...where, tenant_id: tenantId, site_id: siteId },
        include: buildPickListInclude(tenantId),
        skip,
        take: pageSize,
        orderBy: buildPickListOrderBy(params.sortField, params.sortDirection),
      }),
      prisma.workshopOrder.count({
        where: { ...where, tenant_id: tenantId, site_id: siteId },
      }),
    ]);
    orders = data;
    total = count;
  }

  return {
    data: orders.map(({ mechanic, ...order }) => ({
      ...normalizeWorkshopOrder(order),
      mechanic_name: mechanic?.name ?? null,
      pick_stage: pickStageOfRow(order, window, approvals.get(order.id)),
      pick_approval: approvals.get(order.id) ?? null,
    })),
    meta: { total, page, pageSize, pageCount: Math.ceil(total / pageSize) },
  };
}
