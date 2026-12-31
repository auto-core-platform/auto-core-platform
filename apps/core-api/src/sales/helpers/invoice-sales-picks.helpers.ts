import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { Prisma, TransactionType, type InvoiceItem } from '@prisma/client';
import type { AtpService } from '../../inventory/atp.service.js';
import type { StockMoveService } from '../../inventory/stock-move.service.js';
import { openPickQuantity } from '../sales-order/sales-pick.helpers.js';

import Decimal = Prisma.Decimal;

/** A line whose goods leave the stock: of an invoice or of a delivery (AUT-4530). */
export type SaleStockLine = Pick<
  InvoiceItem,
  'id' | 'catalog_item_id' | 'quantity' | 'description'
>;

/** A stock booking of the sale, not stored yet, and the line it belongs to. */
export interface SaleIssue {
  itemId: string;
  row: Prisma.InventoryTransactionCreateManyInput & { id: string };
}

export interface OpenSalesPick {
  id: string;
  site_id: string;
  catalog_item_id: string;
  source_location_id: string;
  pick_location_id: string;
  open: Prisma.Decimal;
}

export interface PickConsumption {
  /** Line that takes the pick; picks are shared per article, so it cannot be derived later. */
  itemId: string;
  pick: OpenSalesPick;
  quantity: Prisma.Decimal;
}

export interface SalesPickPlan {
  picks: OpenSalesPick[];
  consumptions: PickConsumption[];
  /** Quantity per invoice item id that the picks do not cover (today's allocation takes it). */
  remainingByItemId: Map<string, Prisma.Decimal>;
}

/**
 * Locks the order lines (same lock as a web pick), then loads the open picks of the order.
 * Concurrent picks and releases of the order queue up behind the invoice.
 */
export async function loadOpenSalesPicks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  salesOrderId: string,
): Promise<OpenSalesPick[]> {
  // One statement for any number of lines, so finalization cost does not grow with the order size.
  await tx.salesOrderItem.updateMany({
    where: { sales_order_id: salesOrderId, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  const rows = await tx.salesOrderItemPick.findMany({
    where: {
      tenant_id: tenantId,
      sales_order_item: { sales_order_id: salesOrderId },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows
    .map((row) => ({
      id: row.id,
      site_id: row.site_id,
      catalog_item_id: row.catalog_item_id,
      source_location_id: row.source_location_id,
      pick_location_id: row.pick_location_id,
      open: openPickQuantity(row),
    }))
    .filter((pick) => pick.open.gt(0));
}

/** Takes up to `wanted` from the pool of the item's picks (oldest first). */
function takeFromPicks(
  picks: readonly OpenSalesPick[],
  poolByPickId: Map<string, Prisma.Decimal>,
  catalogItemId: string,
  wanted: Prisma.Decimal,
): Omit<PickConsumption, 'itemId'>[] {
  const taken: Omit<PickConsumption, 'itemId'>[] = [];
  let remaining = wanted;
  for (const pick of picks) {
    const left = poolByPickId.get(pick.id) ?? new Decimal(0);
    if (remaining.lte(0)) break;
    if (pick.catalog_item_id !== catalogItemId || left.lte(0)) continue;
    const take = Decimal.min(left, remaining);
    poolByPickId.set(pick.id, left.sub(take));
    taken.push({ pick, quantity: take });
    remaining = remaining.sub(take);
  }
  return taken;
}

/** Assigns the open picks to the invoice items per catalog item (oldest pick first). */
export function planSalesPickConsumption(
  picks: readonly OpenSalesPick[],
  items: ReadonlyArray<{
    id: string;
    catalog_item_id: string | null;
    quantity: Prisma.Decimal.Value;
  }>,
): SalesPickPlan {
  const poolByPickId = new Map(picks.map((pick) => [pick.id, pick.open]));
  const consumptions: PickConsumption[] = [];
  const remainingByItemId = new Map<string, Prisma.Decimal>();
  for (const item of items) {
    const wanted = new Decimal(item.quantity);
    const taken = takeFromPicks(
      picks,
      poolByPickId,
      item.catalog_item_id ?? '',
      wanted,
    );
    consumptions.push(...taken.map((entry) => ({ ...entry, itemId: item.id })));
    remainingByItemId.set(
      item.id,
      taken.reduce((rest, entry) => rest.sub(entry.quantity), wanted),
    );
  }
  return {
    picks: picks.map((pick) => ({
      ...pick,
      open: poolByPickId.get(pick.id) ?? pick.open,
    })),
    consumptions,
    remainingByItemId,
  };
}

export function buildPickSaleIssues(
  plan: SalesPickPlan | null,
  context: {
    tenantId: string;
    invoiceNumber: string;
    createdByUserId: string | null;
  },
): SaleIssue[] {
  return (plan?.consumptions ?? []).map(({ itemId, pick, quantity }) => ({
    itemId,
    row: {
      id: randomUUID(),
      tenant_id: context.tenantId,
      site_id: pick.site_id,
      item_id: pick.catalog_item_id,
      location_id: pick.pick_location_id,
      quantity: quantity.negated(),
      type: TransactionType.SALE_ISSUE,
      reference_id: context.invoiceNumber,
      created_by_user_id: context.createdByUserId,
    },
  }));
}

async function findPickStockId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  pick: OpenSalesPick,
): Promise<string> {
  const stock = await tx.inventoryStock.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: pick.site_id,
      catalog_item_id: pick.catalog_item_id,
      location_id: pick.pick_location_id,
    },
    select: { id: true },
  });
  if (!stock) throw new NotFoundException('Pick location stock not found');
  return stock.id;
}

/** Lowers the reservation on `KOM` by what the invoice consumes; the sale deduction follows. */
export async function releaseConsumedReservations(
  tx: Prisma.TransactionClient,
  atpService: AtpService,
  tenantId: string,
  plan: SalesPickPlan | null,
): Promise<void> {
  for (const { pick, quantity } of plan?.consumptions ?? []) {
    await atpService.releaseOnHand(
      {
        stockId: await findPickStockId(tx, tenantId, pick),
        quantity,
        siteId: pick.site_id,
      },
      tx,
    );
  }
}

async function markPicksConsumed(
  tx: Prisma.TransactionClient,
  tenantId: string,
  consumptions: readonly PickConsumption[],
): Promise<void> {
  for (const { pick, quantity } of consumptions) {
    await tx.salesOrderItemPick.updateMany({
      where: { id: pick.id, tenant_id: tenantId },
      data: { consumed_quantity: { increment: quantity } },
    });
  }
}

async function releaseUnconsumedPicks(
  tx: Prisma.TransactionClient,
  deps: { atpService: AtpService; stockMoveService: StockMoveService },
  tenantId: string,
  picks: readonly OpenSalesPick[],
): Promise<void> {
  for (const pick of picks) {
    if (!pick.open.gt(0)) continue;
    const stockId = await findPickStockId(tx, tenantId, pick);
    await deps.atpService.releaseOnHand(
      { stockId, quantity: pick.open, siteId: pick.site_id },
      tx,
    );
    await deps.stockMoveService.moveWithinSite(
      {
        itemId: pick.catalog_item_id,
        fromLocationId: pick.pick_location_id,
        toLocationId: pick.source_location_id,
        quantity: pick.open,
      },
      tx,
    );
    await tx.salesOrderItemPick.updateMany({
      where: { id: pick.id, tenant_id: tenantId },
      data: { released_quantity: { increment: pick.open } },
    });
  }
}

async function reconcilePickStocks(
  tx: Prisma.TransactionClient,
  atpService: AtpService,
  tenantId: string,
  picks: readonly OpenSalesPick[],
): Promise<void> {
  const seen = new Set<string>();
  for (const pick of picks) {
    const stockId = await findPickStockId(tx, tenantId, pick);
    if (seen.has(stockId)) continue;
    seen.add(stockId);
    await atpService.reconcileStock(stockId, tx, pick.site_id);
  }
}

/** Plan of the order's picks against the invoice items; null for invoices without a sales order. */
export async function loadSalesPickPlan(
  tx: Prisma.TransactionClient,
  tenantId: string,
  salesOrderId: string | null,
  invoiceItems: Parameters<typeof planSalesPickConsumption>[1],
  stockMoveService: StockMoveService | undefined,
): Promise<SalesPickPlan | null> {
  // Only the sales-order invoice path wires the move service that releases unconsumed picks.
  if (!salesOrderId || !stockMoveService) return null;
  return planSalesPickConsumption(
    await loadOpenSalesPicks(tx, tenantId, salesOrderId),
    invoiceItems,
  );
}

/** What today's allocation still has to take for an invoice item after its picks were consumed. */
export function quantityLeftForAllocation(
  plan: SalesPickPlan | null,
  itemId: string,
  quantity: Prisma.Decimal,
): Prisma.Decimal {
  return plan?.remainingByItemId.get(itemId) ?? quantity;
}

export interface PickStockUpdate {
  catalog_item_id: string;
  stockId: string;
  locationId: string;
  quantityToDeduct: Prisma.Decimal;
}

/** Adds the KOM deductions of the consumed picks to the stock updates of the sale. */
export async function addPickStockUpdates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  plan: SalesPickPlan | null,
  updates: Map<string, PickStockUpdate>,
): Promise<void> {
  for (const { pick, quantity } of plan?.consumptions ?? []) {
    const key = `${pick.catalog_item_id}_${pick.pick_location_id}`;
    const existing = updates.get(key) ?? {
      catalog_item_id: pick.catalog_item_id,
      stockId: await findPickStockId(tx, tenantId, pick),
      locationId: pick.pick_location_id,
      quantityToDeduct: new Decimal(0),
    };
    existing.quantityToDeduct = existing.quantityToDeduct.add(quantity);
    updates.set(key, existing);
  }
}

/** After the sale deduction: books the consumption and sends the unconsumed pick quantity back. */
export async function settleSalesPicks(
  tx: Prisma.TransactionClient,
  deps: { atpService: AtpService; stockMoveService?: StockMoveService },
  tenantId: string,
  plan: SalesPickPlan | null,
): Promise<void> {
  if (!plan || !deps.stockMoveService) return;
  await markPicksConsumed(tx, tenantId, plan.consumptions);
  await releaseUnconsumedPicks(
    tx,
    { atpService: deps.atpService, stockMoveService: deps.stockMoveService },
    tenantId,
    plan.picks,
  );
  await reconcilePickStocks(tx, deps.atpService, tenantId, plan.picks);
}
