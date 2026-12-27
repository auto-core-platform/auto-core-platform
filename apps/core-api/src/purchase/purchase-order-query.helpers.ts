import { NotFoundException } from '@nestjs/common';
import { purchaseOrderNotFound } from './purchase-order-not-found.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from './purchase-order-item-order.js';
import { PurchaseOrderStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PaginatedPurchaseOrderResult } from './purchase.service.js';
import {
  embedCatalogItemForHttp,
  mapNestedCatalogItemsForHttp,
} from '../inventory/catalog-item-response.mapper.js';
import {
  JOB_RESERVATION_SELECT,
  withJobReservations,
} from './purchase-order-job-reservation.mapper.js';
import {
  SALES_LINK_SELECT,
  withSalesLinks,
} from './purchase-order-sales-link.mapper.js';
import {
  REPLACEMENT_LINKS_INCLUDE,
  withReplacementLinks,
} from './purchase-order-replacement.mapper.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import { lineNetAmount } from '../common/utils/unit-price.js';

export function buildLegacyPurchaseOrderWhere(
  tenantId: string,
  siteId: string,
  params?: string,
): Prisma.PurchaseOrderWhereInput {
  const status = typeof params === 'string' ? params : 'all';
  if (status === 'open') {
    return {
      tenant_id: tenantId,
      site_id: siteId,
      status: {
        in: [
          PurchaseOrderStatus.DRAFT,
          PurchaseOrderStatus.SENT,
          PurchaseOrderStatus.PARTIAL,
        ],
      },
    };
  }
  return {
    tenant_id: tenantId,
    site_id: siteId,
  };
}

export function isPurchaseOrderFindManyArgs(
  params?: Prisma.PurchaseOrderFindManyArgs | string,
): params is Prisma.PurchaseOrderFindManyArgs {
  return (
    typeof params === 'object' &&
    params !== null &&
    ('where' in params || 'orderBy' in params || 'skip' in params)
  );
}

export async function executeGetPurchaseOrderItems(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      items: {
        ...PURCHASE_ORDER_ITEMS_ORDERED,
        include: { catalog_item: true },
      },
    },
  });

  if (!po) {
    throw new NotFoundException('Purchase Order not found');
  }

  return po.items.map((item) => embedCatalogItemForHttp(item));
}

export async function executeGetPurchaseOrderItem(
  prisma: PrismaService,
  tenantId: string,
  orderId: string,
  itemId: string,
) {
  const item = await prisma.purchaseOrderItem.findFirst({
    where: {
      id: itemId,
      purchase_order_id: orderId,
      tenant_id: tenantId,
    },
    include: { catalog_item: true },
  });

  if (!item) {
    throw new NotFoundException('Purchase order item not found');
  }

  return embedCatalogItemForHttp(item);
}

/** Lines of an order with everything the order page and the receive screens show. */
export const PURCHASE_ORDER_DETAIL_ITEMS = {
  ...PURCHASE_ORDER_ITEMS_ORDERED,
  include: {
    catalog_item: true,
    parts_reservation: { select: JOB_RESERVATION_SELECT },
    sales_order: { select: SALES_LINK_SELECT },
    sales_order_item: { select: { catalog_item_id: true } },
    ...REPLACEMENT_LINKS_INCLUDE,
  },
} satisfies Prisma.PurchaseOrder$itemsArgs;

export function toPurchaseOrderDetail(
  order: Prisma.PurchaseOrderGetPayload<{
    include: { items: typeof PURCHASE_ORDER_DETAIL_ITEMS };
  }>,
) {
  return withReplacementLinks(
    withSalesLinks(withJobReservations(mapNestedCatalogItemsForHttp(order))),
  );
}

export async function executeFindOnePurchaseOrder(
  prisma: PrismaService,
  tenantId: string,
  authorizedSiteIds: string[],
  id: string,
) {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
    include: {
      vendor: { include: { supportedBrands: true } },
      // AUT-3299: the send dialog warns when the delivery address is incomplete.
      site: {
        select: {
          name: true,
          address_street: true,
          address_zip: true,
          address_city: true,
        },
      },
      items: PURCHASE_ORDER_DETAIL_ITEMS,
    },
  });
  if (!order) {
    throw purchaseOrderNotFound();
  }
  return toPurchaseOrderDetail(order);
}

export async function executeFindAllPurchaseOrders(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  params?: Prisma.PurchaseOrderFindManyArgs | string,
): Promise<PaginatedPurchaseOrderResult> {
  if (isPurchaseOrderFindManyArgs(params)) {
    const scopedWhere = {
      ...(params.where ?? {}),
      tenant_id: tenantId,
      site_id: siteId,
    };
    const [data, total] = await Promise.all([
      prisma.purchaseOrder.findMany({
        ...params,
        where: scopedWhere,
        include: { vendor: true, items: PURCHASE_ORDER_ITEMS_ORDERED },
        orderBy: withIdTieBreak(params.orderBy),
      }),
      prisma.purchaseOrder.count({
        where: scopedWhere,
      }),
    ]);
    return { data, total };
  }

  const where = buildLegacyPurchaseOrderWhere(tenantId, siteId, params);
  const data = await prisma.purchaseOrder.findMany({
    where: { ...where, tenant_id: tenantId, site_id: siteId },
    include: { vendor: true, items: PURCHASE_ORDER_ITEMS_ORDERED },
    orderBy: { createdAt: 'desc' },
  });
  return { data, total: data.length };
}

/**
 * Offset list sorted by order value (sum of quantity x unit cost). Raw SQL is banned (AUT-65), so the value is
 * computed from a slim projection (id, order number, line quantity and cost) of ALL matching orders: the total and
 * the order are exact, nothing is capped. Only the requested page is then loaded with its relations.
 * Equal values fall back to the order number ascending, whatever the direction.
 */
export async function executeFindAllPurchaseOrdersByTotal(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  params: Prisma.PurchaseOrderFindManyArgs,
  direction: 'asc' | 'desc',
  skip: number,
  take: number,
): Promise<PaginatedPurchaseOrderResult> {
  const where = {
    ...(params.where ?? {}),
    tenant_id: tenantId,
    site_id: siteId,
  };
  const slim = await prisma.purchaseOrder.findMany({
    where,
    select: {
      id: true,
      order_number: true,
      items: { select: { quantity: true, unit_cost: true } },
    },
  });
  const sign = direction === 'desc' ? -1 : 1;
  const sortedIds = slim
    .map((order) => ({ order, total: purchaseOrderTotal(order.items) }))
    .sort(
      (a, b) =>
        sign * a.total.comparedTo(b.total) ||
        a.order.order_number.localeCompare(b.order.order_number) ||
        a.order.id.localeCompare(b.order.id),
    )
    .map(({ order }) => order.id);
  const pageIds = sortedIds.slice(skip, skip + take);
  if (pageIds.length === 0) return { data: [], total: sortedIds.length };

  const rows = await prisma.purchaseOrder.findMany({
    where: { id: { in: pageIds }, tenant_id: tenantId, site_id: siteId },
    include: { vendor: true, items: PURCHASE_ORDER_ITEMS_ORDERED },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    data: pageIds.flatMap((id) => byId.get(id) ?? []),
    total: sortedIds.length,
  };
}

function purchaseOrderTotal(
  items: { quantity: Prisma.Decimal; unit_cost: Prisma.Decimal | null }[],
): Prisma.Decimal {
  return items.reduce(
    (sum, item) =>
      item.unit_cost
        ? sum.plus(lineNetAmount(item.quantity, item.unit_cost))
        : sum,
    new Prisma.Decimal(0),
  );
}
