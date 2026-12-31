import { Prisma, SalesOrderStatus } from '@prisma/client';
import { shiftReservedQuantity } from '../../inventory/atp.service.js';
import type { InventoryValuationService } from '../../inventory/inventory-valuation.service.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { sellableSiteStockWhere } from '../../inventory/inventory-site-stock.js';
import {
  openPickQuantity,
  planPickAllocation,
} from '../sales-order/sales-pick.helpers.js';
import { DOCUMENT_LINE_ORDER } from './document-line-order.js';
import { lockSaleStockRows } from './invoice-inventory.helpers.js';

import Decimal = Prisma.Decimal;

/** AUT-3363: from "confirmed" until invoiced or cancelled an order holds the stock for its lines. */
export const RESERVING_SALES_ORDER_STATUSES: ReadonlySet<SalesOrderStatus> =
  new Set([
    SalesOrderStatus.CONFIRMED,
    SalesOrderStatus.IN_PROGRESS,
    SalesOrderStatus.COMPLETED,
  ]);

/** Order rows in id order: the first lock of every change to an order's stock. It leaves `updatedAt` as is. */
export async function lockOrderRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderIds: readonly string[],
): Promise<void> {
  for (const id of [...new Set(orderIds)].sort()) {
    await lockSingleTenantTableRow(tx, 'sales_orders', tenantId, id);
  }
}

/**
 * Every stock row the change can touch, in one sorted statement: all bins of the orders' articles at their site,
 * the held ones, the sellable ones and `KOM`. Locking them bit by bit would cross another order's locks.
 */
async function lockOrderStockRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderIds: readonly string[],
  extraItemIds: readonly string[],
  extraSiteId?: string,
): Promise<void> {
  const lines =
    orderIds.length === 0
      ? []
      : await tx.salesOrderItem.findMany({
          where: {
            tenant_id: tenantId,
            sales_order_id: { in: [...orderIds] },
          },
          select: {
            catalog_item_id: true,
            sales_order: { select: { site_id: true } },
          },
        });
  const itemIds = [
    ...new Set([
      ...lines.flatMap((line) => line.catalog_item_id ?? []),
      ...extraItemIds,
    ]),
  ];
  // Every order has a line, a free invoice's hidden one aside, which holds no stock.
  const siteIds = [
    ...new Set([
      ...lines.flatMap((line) => line.sales_order?.site_id ?? []),
      ...(extraSiteId ? [extraSiteId] : []),
    ]),
  ];
  if (siteIds.length === 0 || itemIds.length === 0) return;
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      catalog_item_id: { in: itemIds },
    },
    select: { id: true },
  });
  await lockSaleStockRows(
    tx,
    tenantId,
    stocks.map((stock) => ({ stockId: stock.id })),
  );
}

/**
 * The locks every change of an order's stock takes before it reads or writes anything: the order row, then the
 * stock rows. `extraItemIds` names articles the change brings in that the order does not list yet.
 */
export async function lockOrderForStock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  extraItemIds: readonly string[] = [],
): Promise<void> {
  await lockOrdersForStock(tx, tenantId, [orderId], extraItemIds);
}

/** `lockOrderForStock` for a change that touches several orders. */
export async function lockOrdersForStock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderIds: readonly string[],
  extraItemIds: readonly string[] = [],
): Promise<void> {
  if (orderIds.length === 0) return;
  await lockOrderRows(tx, tenantId, orderIds);
  await lockOrderStockRows(tx, tenantId, orderIds, extraItemIds);
}

/**
 * A receipt locks before it books, like every other change of an order's stock: the rows of the customer orders
 * it serves (if any), then valuation (the booking takes it before stock), then all stock rows it can touch in one
 * sorted statement. Booking line by line, or order by order, would cross the lock of a confirmation (AUT-3363).
 */
export async function lockOrdersForReceipt(
  tx: Prisma.TransactionClient,
  receipt: {
    tenantId: string;
    siteId: string;
    salesOrderItemIds: readonly string[];
    receivedItemIds: readonly string[];
  },
  valuation: Pick<InventoryValuationService, 'lockForCostDecision'>,
): Promise<void> {
  const { tenantId, siteId, salesOrderItemIds, receivedItemIds } = receipt;
  if (receivedItemIds.length === 0) return;
  const lines =
    salesOrderItemIds.length === 0
      ? []
      : await tx.salesOrderItem.findMany({
          where: { tenant_id: tenantId, id: { in: [...salesOrderItemIds] } },
          select: { sales_order_id: true },
        });
  const orderIds = lines.map((line) => line.sales_order_id);
  await lockOrderRows(tx, tenantId, orderIds);
  await valuation.lockForCostDecision(
    tx,
    tenantId,
    receivedItemIds.map((itemId) => ({ siteId, itemId })),
  );
  await lockOrderStockRows(tx, tenantId, orderIds, receivedItemIds, siteId);
}

/**
 * Frees everything the order holds on the bins. The rows are deleted with it, so a second call changes nothing.
 * They are read under the order lock: a pick running alongside cannot swap them underneath.
 */
export async function releaseOrderReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string | null,
): Promise<void> {
  if (!orderId) return;
  await lockOrderForStock(tx, tenantId, orderId);
  const rows = await tx.salesOrderItemReservation.findMany({
    where: {
      tenant_id: tenantId,
      sales_order_item: { sales_order_id: orderId },
    },
  });
  if (rows.length === 0) return;
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      OR: rows.map((row) => ({
        site_id: row.site_id,
        catalog_item_id: row.catalog_item_id,
        location_id: row.location_id,
      })),
    },
    select: {
      id: true,
      site_id: true,
      catalog_item_id: true,
      location_id: true,
    },
  });
  for (const row of rows) {
    const stock = stocks.find(
      (entry) =>
        entry.site_id === row.site_id &&
        entry.catalog_item_id === row.catalog_item_id &&
        entry.location_id === row.location_id,
    );
    if (!stock) continue;
    await shiftReservedQuantity(tx, {
      tenantId,
      stockId: stock.id,
      delta: row.quantity.neg(),
    });
  }
  await tx.salesOrderItemReservation.deleteMany({
    where: { tenant_id: tenantId, id: { in: rows.map((row) => row.id) } },
  });
}

/**
 * Frees the order's hold for the sale that issues it, so it is consumed exactly once. The valuation rows of the
 * sold articles are locked first: goods receipts take valuation before stock, and so must the invoice.
 */
export async function releaseReservationsForSale(
  tx: Prisma.TransactionClient,
  sale: {
    tenantId: string;
    siteId: string;
    orderId: string | null;
    invoiceItems: ReadonlyArray<{ catalog_item_id: string | null }>;
  },
  valuation: Pick<InventoryValuationService, 'lockForCostDecision'>,
): Promise<void> {
  const { tenantId, siteId, orderId } = sale;
  const itemIds = new Set(
    sale.invoiceItems.flatMap((item) => item.catalog_item_id ?? []),
  );
  await valuation.lockForCostDecision(
    tx,
    tenantId,
    [...itemIds].map((itemId) => ({ siteId, itemId })),
  );
  if (orderId) await lockOrderForStock(tx, tenantId, orderId, [...itemIds]);
  await releaseOrderReservations(tx, tenantId, orderId);
}

/** The order and the site it lives on. */
export interface ReservationTarget {
  tenantId: string;
  siteId: string;
  orderId: string;
}

interface ReservableLine {
  id: string;
  catalog_item_id: string;
  needed: Prisma.Decimal;
}

/** The order's article lines with what picking has not set aside or handed over yet; empty unless it reserves. */
async function loadReservableLines(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, orderId }: ReservationTarget,
): Promise<ReservableLine[]> {
  const order = await tx.salesOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      status: true,
      items: {
        where: { catalog_item_id: { not: null } },
        orderBy: [...DOCUMENT_LINE_ORDER],
        select: {
          id: true,
          catalog_item_id: true,
          quantity: true,
          picks: { select: { quantity: true, released_quantity: true } },
        },
      },
    },
  });
  if (!order || !RESERVING_SALES_ORDER_STATUSES.has(order.status)) return [];
  return order.items.map((item) => ({
    id: item.id,
    catalog_item_id: item.catalog_item_id as string,
    needed: item.picks.reduce(
      (rest, pick) => rest.sub(pick.quantity).add(pick.released_quantity),
      new Decimal(item.quantity),
    ),
  }));
}

/** Sellable stock rows of the lines' parts at the site with their free quantity; the release locked them. */
async function readFreeStock(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; itemIds: string[] },
) {
  const rows = await tx.inventoryStock.findMany({
    where: { ...sellableSiteStockWhere(scope), site_id: scope.siteId },
    select: {
      id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
      location: { select: { code: true } },
    },
  });
  return rows.map((stock) => ({
    stockId: stock.id,
    itemId: stock.catalog_item_id,
    locationId: stock.location_id,
    code: stock.location.code,
    free: new Decimal(stock.quantity_on_hand).sub(stock.quantity_reserved),
  }));
}

/**
 * Brings the reservation of an order in line with its status and lines: frees what it holds, then, while it
 * reserves, holds as much of each line as is free at its site. Missing stock never blocks the change.
 */
export async function syncOrderReservations(
  tx: Prisma.TransactionClient,
  target: ReservationTarget,
): Promise<void> {
  const { tenantId, siteId, orderId } = target;
  await releaseOrderReservations(tx, tenantId, orderId);
  const lines = await loadReservableLines(tx, target);
  const open = lines.filter((line) => line.needed.gt(0));
  if (open.length === 0) return;
  const stocks = await readFreeStock(tx, {
    tenantId,
    siteId,
    itemIds: [...new Set(open.map((line) => line.catalog_item_id))],
  });
  for (const line of open) {
    const candidates = stocks.filter(
      (stock) => stock.itemId === line.catalog_item_id && stock.free.gt(0),
    );
    const free = candidates.reduce(
      (sum, stock) => sum.add(stock.free),
      new Decimal(0),
    );
    const plan = planPickAllocation(
      candidates,
      Decimal.min(free, line.needed),
      [],
    );
    for (const { locationId, quantity } of plan ?? []) {
      const stock = candidates.find((entry) => entry.locationId === locationId);
      if (!stock || quantity.lte(0)) continue;
      stock.free = stock.free.sub(quantity);
      await shiftReservedQuantity(tx, {
        tenantId,
        stockId: stock.stockId,
        delta: quantity,
      });
      await tx.salesOrderItemReservation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          sales_order_item_id: line.id,
          catalog_item_id: line.catalog_item_id,
          location_id: locationId,
          quantity,
        },
      });
    }
  }
}

/** Quantity held on the bins per order line. */
export async function reservedQuantitiesByItem(
  db: Pick<Prisma.TransactionClient, 'salesOrderItemReservation'>,
  itemIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const rows =
    itemIds.length === 0
      ? []
      : await db.salesOrderItemReservation.findMany({
          where: { sales_order_item_id: { in: itemIds } },
          select: { sales_order_item_id: true, quantity: true },
        });
  const totals = new Map<string, Prisma.Decimal>();
  for (const row of rows) {
    totals.set(
      row.sales_order_item_id,
      row.quantity.add(totals.get(row.sales_order_item_id) ?? 0),
    );
  }
  return totals;
}

export interface OrderHold {
  catalog_item_id: string;
  order_id: string;
  order_number: string;
  quantity: Prisma.Decimal;
}

const holderSelect = {
  select: {
    sales_order: { select: { id: true, order_number: true } },
  },
} as const;

/** Which sales orders hold the parts at one site: reservations and picks still set aside. */
export async function loadSalesOrderHolds(
  db: Pick<
    Prisma.TransactionClient,
    'salesOrderItemReservation' | 'salesOrderItemPick'
  >,
  scope: { tenantId: string; siteId: string; itemIds: string[] },
): Promise<OrderHold[]> {
  if (scope.itemIds.length === 0) return [];
  const where = {
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
    catalog_item_id: { in: scope.itemIds },
  };
  const [reservations, picks] = await Promise.all([
    db.salesOrderItemReservation.findMany({
      where,
      select: {
        catalog_item_id: true,
        quantity: true,
        sales_order_item: holderSelect,
      },
    }),
    db.salesOrderItemPick.findMany({
      where,
      select: {
        catalog_item_id: true,
        quantity: true,
        released_quantity: true,
        consumed_quantity: true,
        sales_order_item: holderSelect,
      },
    }),
  ]);
  const held = [
    ...reservations,
    ...picks.map((pick) => ({
      ...pick,
      quantity: openPickQuantity(pick),
    })),
  ];
  const holds = new Map<string, OrderHold>();
  for (const row of held) {
    if (row.quantity.lte(0)) continue;
    const order = row.sales_order_item.sales_order;
    const key = `${row.catalog_item_id}|${order.id}`;
    holds.set(key, {
      catalog_item_id: row.catalog_item_id,
      order_id: order.id,
      order_number: order.order_number,
      quantity: row.quantity.add(holds.get(key)?.quantity ?? 0),
    });
  }
  return [...holds.values()].sort((a, b) =>
    a.order_number.localeCompare(b.order_number),
  );
}
