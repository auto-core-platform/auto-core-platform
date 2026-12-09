import { NotFoundException } from '@nestjs/common';
import { PurchaseOrderStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PaginatedPurchaseOrderResult } from './purchase.service.js';
import {
  embedCatalogItemForHttp,
  mapNestedCatalogItemsForHttp,
} from '../inventory/catalog-item-response.mapper.js';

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
      items: {
        include: { catalog_item: true },
      },
    },
  });
  return order ? mapNestedCatalogItemsForHttp(order) : null;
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
        include: { vendor: true, items: true },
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
    include: { vendor: true, items: true },
    orderBy: { createdAt: 'desc' },
  });
  return { data, total: data.length };
}

/** Hard ceiling of rows loaded to sort by the computed order value. */
const TOTAL_SORT_ROW_CAP = 2000;

export function purchaseOrderTotal(order: {
  items: { quantity: Prisma.Decimal; unit_cost: Prisma.Decimal }[];
}): Prisma.Decimal {
  return order.items.reduce(
    (sum, item) => sum.plus(item.quantity.mul(item.unit_cost)),
    new Prisma.Decimal(0),
  );
}

/** Offset list sorted by order value (sum of quantity x unit cost): sorted in memory, then paged. */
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
  const rows = await prisma.purchaseOrder.findMany({
    where,
    include: { vendor: true, items: true },
    take: TOTAL_SORT_ROW_CAP,
  });
  const sign = direction === 'desc' ? -1 : 1;
  const sorted = rows
    .map((order) => ({ order, total: purchaseOrderTotal(order) }))
    .sort(
      (a, b) =>
        sign * a.total.comparedTo(b.total) ||
        a.order.order_number.localeCompare(b.order.order_number),
    )
    .map(({ order }) => order);
  return { data: sorted.slice(skip, skip + take), total: sorted.length };
}
