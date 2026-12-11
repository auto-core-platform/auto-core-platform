import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildWorkshopOrderFindAllWhere,
  buildWorkshopOrderOrderBy,
  ORDER_WITH_RELATIONS,
  resolveFindAllPagination,
} from './workshop-intake-query.helpers.js';
import {
  normalizeWorkshopOrder,
  type WorkshopOrderWithRelations,
} from './workshop-order.helpers.js';

/** AUT-2051: orders in these statuses can still be picked (mirrors the pick queue in the web app). */
export const PICK_ELIGIBLE_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

/** Lines already staged, issued or cancelled need no further picking (AUT-2042). */
const CLOSED_PART_STATUSES = ['STAGED', 'CONSUMED', 'CANCELLED'] as const;

export interface PickListParams {
  search?: string;
  page?: number;
  pageSize?: number;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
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

export function buildPickListWhere(
  tenantId: string,
  siteId: string,
  search?: string,
): Prisma.WorkshopOrderWhereInput {
  return {
    ...buildWorkshopOrderFindAllWhere(tenantId, siteId, search),
    status: { in: PICK_ELIGIBLE_ORDER_STATUSES },
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: { some: { tenant_id: tenantId, ...OPEN_PICK_LINE_WHERE } },
      },
    },
  };
}

const AGGREGATE_SORT_FIELDS = new Set(['partLines', 'requiredQty']);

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
            select: { quantity: true },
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
      metric:
        params.sortField === 'partLines'
          ? lines.length
          : lines.reduce((sum, line) => sum + Number(line.quantity), 0),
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
  const where = buildPickListWhere(tenantId, siteId, params.search);

  let orders: WorkshopOrderWithRelations[];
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
      include: ORDER_WITH_RELATIONS,
    });
    const byId = new Map(loaded.map((order) => [order.id, order]));
    orders = ranked.ids.flatMap((id) => byId.get(id) ?? []);
    total = ranked.total;
  } else {
    const [data, count] = await Promise.all([
      prisma.workshopOrder.findMany({
        where: { ...where, tenant_id: tenantId, site_id: siteId },
        include: ORDER_WITH_RELATIONS,
        skip,
        take: pageSize,
        orderBy: [
          buildWorkshopOrderOrderBy(params.sortField, params.sortDirection),
          { id: 'asc' },
        ],
      }),
      prisma.workshopOrder.count({
        where: { ...where, tenant_id: tenantId, site_id: siteId },
      }),
    ]);
    orders = data;
    total = count;
  }

  return {
    data: orders.map((order) => normalizeWorkshopOrder(order)),
    meta: { total, page, pageSize, pageCount: Math.ceil(total / pageSize) },
  };
}
