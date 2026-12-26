import { LocationType, Prisma, PurchaseOrderStatus } from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { sellableSiteStockWhere } from '../inventory/inventory-site-stock.js';
import { ZERO } from './parts-requisition-lifecycle.types.js';

/** Purchase orders that are on their way: sent (or partly delivered) and not cancelled. */
const OPEN_ORDER_STATUSES = [
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
] as const;

export type OpenOrderCoverage = {
  purchaseOrderId: string;
  orderNumber: string;
  quantity: Prisma.Decimal;
};

export type ItemCoverage = {
  /** Sellable stock of the active site (staging totes and in-transit excluded). */
  freeQuantity: Prisma.Decimal;
  /** Free quantity per bin, largest first: only bins can be reserved from. */
  bins: Array<{ locationId: string; available: Prisma.Decimal }>;
  /** Open, not job-bound purchase order quantities of the active site. */
  openOrders: OpenOrderCoverage[];
  /** Vendors to propose for the item, best first (AUT-2781). */
  vendorIds: string[];
};

type CoverageClient = Pick<
  Prisma.TransactionClient,
  'inventoryStock' | 'purchaseOrderItem' | 'vendorArticle'
>;
type CoverageScope = { tenantId: string; siteId: string; itemIds: string[] };

export function emptyCoverage(): ItemCoverage {
  return { freeQuantity: ZERO, bins: [], openOrders: [], vendorIds: [] };
}

async function addFreeStock(
  prisma: CoverageClient,
  atpService: AtpService,
  scope: CoverageScope,
  result: Map<string, ItemCoverage>,
): Promise<void> {
  const stocks = await prisma.inventoryStock.findMany({
    where: { ...sellableSiteStockWhere(scope), site_id: scope.siteId },
    select: {
      id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
      location: { select: { type: true } },
    },
  });
  for (const stock of stocks) {
    const entry = result.get(stock.catalog_item_id);
    if (!entry) continue;
    const available = atpService.sumAtp(
      [
        {
          id: stock.id,
          locationId: stock.location_id,
          quantity_on_hand: stock.quantity_on_hand,
          quantity_reserved: stock.quantity_reserved,
        },
      ],
      { operation: 'parts_shortage_coverage', tenantId: scope.tenantId },
    ).quantityAvailable;
    entry.freeQuantity = entry.freeQuantity.add(available);
    if (stock.location.type === LocationType.bin && available.gt(ZERO)) {
      entry.bins.push({ locationId: stock.location_id, available });
    }
  }
  for (const entry of result.values()) {
    entry.bins.sort((a, b) => b.available.comparedTo(a.available));
  }
}

function addOpenOrder(
  entry: ItemCoverage,
  order: { id: string; orderNumber: string },
  open: Prisma.Decimal,
): void {
  const existing = entry.openOrders.find(
    (candidate) => candidate.purchaseOrderId === order.id,
  );
  if (existing) {
    existing.quantity = existing.quantity.add(open);
    return;
  }
  entry.openOrders.push({
    purchaseOrderId: order.id,
    orderNumber: order.orderNumber,
    quantity: open,
  });
}

async function addOpenOrders(
  prisma: CoverageClient,
  scope: CoverageScope,
  result: Map<string, ItemCoverage>,
): Promise<void> {
  const orderItems = await prisma.purchaseOrderItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: { in: scope.itemIds },
      parts_reservation: { is: null },
      // AUT-4512: a counter order's line belongs to its customer, not to the workshop.
      sales_order_id: null,
      purchase_order: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        status: { in: [...OPEN_ORDER_STATUSES] },
      },
    },
    select: {
      catalog_item_id: true,
      quantity: true,
      quantity_received: true,
      purchase_order: { select: { id: true, order_number: true } },
    },
    orderBy: [{ purchase_order: { order_number: 'asc' } }, { line_no: 'asc' }],
  });
  for (const item of orderItems) {
    const entry = result.get(item.catalog_item_id);
    const open = new Prisma.Decimal(item.quantity).sub(item.quantity_received);
    if (!entry || open.lte(ZERO)) continue;
    addOpenOrder(
      entry,
      {
        id: item.purchase_order.id,
        orderNumber: item.purchase_order.order_number,
      },
      open,
    );
  }
}

/** The vendor last ordered from at the active site first, then the vendors that list the article. */
async function addVendorCandidates(
  prisma: CoverageClient,
  scope: CoverageScope,
  result: Map<string, ItemCoverage>,
): Promise<void> {
  const lastOrdered = await prisma.purchaseOrderItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: { in: scope.itemIds },
      purchase_order: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        status: { not: PurchaseOrderStatus.CANCELLED },
      },
    },
    select: {
      catalog_item_id: true,
      purchase_order: { select: { vendor_id: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    distinct: ['catalog_item_id'],
  });
  const listed = await prisma.vendorArticle.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: { in: scope.itemIds },
    },
    select: { catalog_item_id: true, vendor_id: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  });
  const candidates = [
    ...lastOrdered.map((item) => ({
      catalog_item_id: item.catalog_item_id,
      vendor_id: item.purchase_order.vendor_id,
    })),
    ...listed,
  ];
  for (const { catalog_item_id, vendor_id } of candidates) {
    const entry = result.get(catalog_item_id);
    if (entry && !entry.vendorIds.includes(vendor_id)) {
      entry.vendorIds.push(vendor_id);
    }
  }
}

/**
 * Free stock and open order quantities per catalog item, always inside the tenant and the active site.
 * Display data of the shortage queue: it never changes a reservation or an order by itself.
 */
export async function loadItemCoverage(
  prisma: CoverageClient,
  atpService: AtpService,
  scope: CoverageScope,
): Promise<Map<string, ItemCoverage>> {
  const result = new Map<string, ItemCoverage>(
    scope.itemIds.map((itemId) => [itemId, emptyCoverage()]),
  );
  if (scope.itemIds.length === 0) return result;
  await addFreeStock(prisma, atpService, scope, result);
  await addOpenOrders(prisma, scope, result);
  await addVendorCandidates(prisma, scope, result);
  return result;
}
