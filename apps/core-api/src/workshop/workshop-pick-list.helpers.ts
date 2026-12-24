import { Prisma } from '@prisma/client';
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
import {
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

/** A catalog PART line that is already staged or issued. */
const STAGED_PICK_LINE_WHERE: Prisma.WorkshopTaskLineItemWhereInput = {
  type: 'PART',
  catalog_item_id: { not: null },
  quantity: { gt: 0 },
  part_execution_status: { in: ['STAGED', 'CONSUMED'] },
};

/** AUT-2043: `partial` = at least one line staged, `open` = none staged; both or none keeps every order. */
function pickStateWhere(
  tenantId: string,
  pickState?: string,
): Prisma.WorkshopOrderWhereInput {
  const states = new Set((pickState ?? '').split(',').filter(Boolean));
  if (states.size !== 1) {
    return {};
  }
  const hasStagedLine: Prisma.WorkshopOrderWhereInput = {
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: {
          some: { tenant_id: tenantId, ...STAGED_PICK_LINE_WHERE },
        },
      },
    },
  };
  return states.has('partial') ? hasStagedLine : { NOT: hasStagedLine };
}

/** Pickable rows (open catalog lines) plus, except for "tomorrow", the boxes to put back (AUT-4079). */
function queueRowsWhere(
  tenantId: string,
  window: PickWindow,
  when: PickListWhen = 'all',
): Prisma.WorkshopOrderWhereInput {
  const pickable: Prisma.WorkshopOrderWhereInput = {
    ...pickableStatusWhere(window, when),
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: { some: { tenant_id: tenantId, ...OPEN_PICK_LINE_WHERE } },
      },
    },
  };
  return when === 'tomorrow'
    ? pickable
    : { OR: [pickable, returnOrderWhere(tenantId, window)] };
}

export function buildPickListWhere(
  tenantId: string,
  siteId: string,
  window: PickWindow,
  params: Pick<PickListParams, 'search' | 'pickState' | 'when'> = {},
): Prisma.WorkshopOrderWhereInput {
  const facet = pickStateWhere(tenantId, params.pickState);
  const queueRows = queueRowsWhere(tenantId, window, params.when);
  return {
    ...buildWorkshopOrderFindAllWhere(tenantId, siteId, params.search),
    AND: Object.keys(facet).length > 0 ? [queueRows, facet] : [queueRows],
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

/** AUT-2049 urgency: running jobs first, then earliest start (no start last), then oldest first. */
function urgencyOrderBy(direction: 'asc' | 'desc'): OrderBy[] {
  const reverse = direction === 'asc' ? 'desc' : 'asc';
  return [
    // IN_PROGRESS sorts after INTAKE in the enum, so descending puts running jobs first.
    { status: reverse },
    { scheduled_start_at: { sort: direction, nulls: 'last' } },
    { createdAt: direction },
    { id: 'asc' },
  ];
}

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

/** partLines / requiredQty are derived values: rank the (small) pick-eligible set in one narrow query. */
async function pageIdsByAggregate(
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
    select: {
      id: true,
      createdAt: true,
      tasks: {
        where: { tenant_id: tenantId },
        select: {
          line_items: {
            where: { tenant_id: tenantId, ...OPEN_PICK_LINE_WHERE },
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
      metric: lines.length,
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
  const window = await resolvePickWindow(prisma, tenantId, siteId);
  const where = buildPickListWhere(tenantId, siteId, window, params);

  let orders: PickListOrder[];
  let total: number;
  if (params.sortField && AGGREGATE_SORT_FIELDS.has(params.sortField)) {
    const ranked = await pageIdsByAggregate(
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
      pick_stage: pickStageOfRow(order, window),
    })),
    meta: { total, page, pageSize, pageCount: Math.ceil(total / pageSize) },
  };
}
