import { Prisma, PurchaseCostType, PurchasePriceChoice } from '@prisma/client';
import type { RevaluationRequest } from '../inventory/inventory-revaluation.js';
import { bookBillRevaluation } from '../inventory/inventory-revaluation.js';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { BILLED_LINES_SELECT } from './purchase-billed-goods.helpers.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);

export type BilledLine = {
  purchase_order_item_id: string | null;
  quantity: Decimal;
  shortage_quantity: Decimal;
  complaint_quantity: Decimal;
  released_quantity: Decimal;
  unit_price: Decimal;
  price_choice: PurchasePriceChoice | null;
  booked_unit_difference: Decimal | null;
  cost_type: PurchaseCostType | null;
};

export type BilledGoods = {
  legalEntityId: string;
  catalogItemId: string;
  /** Net price the goods were booked into stock at; null = booked without a value. */
  receiptCost: Decimal | null;
  freightInCost: boolean;
};

const net = (line: BilledLine) => line.quantity.mul(line.unit_price);

/** Cost lines that belong to the cost price of the goods. */
const GOODS_COST_TYPES: ReadonlySet<PurchaseCostType | null> = new Set([
  PurchaseCostType.FREIGHT,
  PurchaseCostType.PACKAGING,
]);

/** Price per unit above (or below) the booked one. A complained price is not the cost of the goods. */
function priceDifference(line: BilledLine, cost: Decimal | null): Decimal {
  if (cost === null) return ZERO;
  const difference = line.unit_price.minus(cost);
  const complained =
    line.price_choice === PurchasePriceChoice.COMPLAINT && difference.gt(0);
  return complained ? ZERO : difference;
}

type GoodsLine<T extends BilledLine> = {
  line: T;
  info: BilledGoods;
  /** Freight and packaging of the whole line. */
  share: Decimal;
};

/** The bill lines of goods, each with its share of freight and packaging by goods value. */
function goodsLines<T extends BilledLine>(
  lines: readonly T[],
  goods: ReadonlyMap<string, BilledGoods>,
): GoodsLine<T>[] {
  const found = lines.flatMap((line) => {
    const info = goods.get(line.purchase_order_item_id ?? '');
    return info && line.quantity.gt(0) ? [{ line, info }] : [];
  });
  const goodsValue = found.reduce((sum, { line }) => sum.plus(net(line)), ZERO);
  const extra = lines
    .filter(
      (line) =>
        !line.purchase_order_item_id && GOODS_COST_TYPES.has(line.cost_type),
    )
    .reduce((sum, line) => sum.plus(net(line)), ZERO);
  return found.map(({ line, info }) => ({
    line,
    info,
    share:
      info.freightInCost && goodsValue.gt(0)
        ? extra.mul(net(line)).div(goodsValue)
        : ZERO,
  }));
}

function sumByPool(
  parts: ReadonlyArray<
    Pick<BilledGoods, 'legalEntityId' | 'catalogItemId'> &
      Pick<RevaluationRequest, 'units' | 'stockableTotal' | 'total'>
  >,
): RevaluationRequest[] {
  const requests = new Map<string, RevaluationRequest>();
  for (const part of parts) {
    const key = `${part.legalEntityId}:${part.catalogItemId}`;
    const sum = requests.get(key);
    requests.set(key, {
      legalEntityId: part.legalEntityId,
      catalogItemId: part.catalogItemId,
      units: part.units.plus(sum?.units ?? ZERO),
      stockableTotal: part.stockableTotal.plus(sum?.stockableTotal ?? ZERO),
      total: part.total.plus(sum?.total ?? ZERO),
    });
  }
  return [...requests.values()];
}

/** The price difference per unit that posting books for each goods line. */
export function bookedUnitDifferences(
  lines: readonly (BilledLine & { id: string })[],
  goods: ReadonlyMap<string, BilledGoods>,
): Array<{ lineId: string; difference: Decimal }> {
  return goodsLines(lines, goods).map(({ line, info }) => ({
    lineId: line.id,
    difference: priceDifference(line, info.receiptCost).toDecimalPlaces(4),
  }));
}

/**
 * Per legal entity and article what the bill changes: the price difference of the billed units plus, where the
 * legal entity says so, its share of freight and packaging. Only delivered units can take it into stock; the rest
 * is a price difference until the goods arrive. Freight of a bill without goods stays expense.
 */
export function collectRevaluations(
  lines: readonly BilledLine[],
  goods: ReadonlyMap<string, BilledGoods>,
): RevaluationRequest[] {
  const parts = goodsLines(lines, goods).map(({ line, info, share }) => {
    const delivered = Decimal.max(
      line.quantity.minus(line.shortage_quantity),
      0,
    );
    const price = priceDifference(line, info.receiptCost);
    return {
      legalEntityId: info.legalEntityId,
      catalogItemId: info.catalogItemId,
      units: delivered,
      stockableTotal: price
        .mul(delivered)
        .plus(share.mul(delivered).div(line.quantity)),
      // Complained missing pieces are to be credited.
      total: price
        .mul(line.quantity.minus(line.complaint_quantity))
        .plus(share),
    };
  });
  return sumByPool(parts).filter(
    (request) => !request.total.toDecimalPlaces(2).isZero(),
  );
}

export type ReceivedGoods = {
  purchaseOrderItemId: string;
  quantity: Decimal;
  receivedBefore: Decimal;
  /** Net price this receipt booked the goods at; null = without a value. */
  unitCost: Decimal | null;
};

type TakenUnits = { quantity: Decimal; complained: Decimal };

/**
 * Which billed and until now missing units the receipt delivers, per bill line in posting order. Complained units
 * are the last ones of a line.
 */
export function allocateReceivedUnits(
  lines: readonly (BilledLine & { id: string })[],
  received: Pick<ReceivedGoods, 'quantity' | 'receivedBefore'>,
): Map<string, TakenUnits> {
  const open = lines.map((line) =>
    Decimal.max(line.shortage_quantity.minus(line.released_quantity), 0),
  );
  const billed = lines.reduce(
    (sum, line) => sum.plus(line.quantity).minus(line.released_quantity),
    ZERO,
  );
  const missing = Decimal.max(billed.minus(received.receivedBefore), 0);
  let skip = Decimal.max(
    open.reduce((sum, value) => sum.plus(value), ZERO).minus(missing),
    0,
  );
  let left = Decimal.min(received.quantity, missing);
  const taken = new Map<string, TakenUnits>();
  lines.forEach((line, index) => {
    const skipped = Decimal.min(skip, open[index]);
    skip = skip.minus(skipped);
    const quantity = Decimal.min(left, open[index].minus(skipped));
    if (quantity.lte(0)) return;
    left = left.minus(quantity);
    // Released complained units no longer count as missing.
    const complained = Decimal.max(
      line.complaint_quantity.minus(line.released_quantity),
      0,
    );
    const accepted = Decimal.max(
      open[index].minus(complained).minus(skipped),
      0,
    );
    taken.set(line.id, {
      quantity,
      complained: Decimal.max(quantity.minus(accepted), 0),
    });
  });
  return taken;
}

/**
 * What a receipt changes for one posted bill: the received units take their price difference and freight share into
 * stock, and what posting had booked for them as price difference is cleared. Complained units were never booked.
 * Lines without a booked difference were posted without revaluation and stay as they are.
 */
export function collectReceiptRevaluations(
  lines: readonly (BilledLine & { id: string })[],
  goods: ReadonlyMap<string, BilledGoods>,
  taken: ReadonlyMap<string, TakenUnits>,
): RevaluationRequest[] {
  const parts = goodsLines(lines, goods).flatMap(({ line, info, share }) => {
    const units = taken.get(line.id);
    const booked = line.booked_unit_difference;
    // Goods booked without a value leave the price difference where it is.
    if (!units || booked === null || info.receiptCost === null) return [];
    const stockable = priceDifference(line, info.receiptCost)
      .mul(units.quantity)
      .plus(share.mul(units.quantity).div(line.quantity));
    const cleared = booked
      .mul(units.quantity.minus(units.complained))
      .plus(share.mul(units.quantity).div(line.quantity));
    return [
      {
        legalEntityId: info.legalEntityId,
        catalogItemId: info.catalogItemId,
        units: units.quantity,
        stockableTotal: stockable,
        total: stockable.minus(cleared),
      },
    ];
  });
  return sumByPool(parts).filter(
    (request) =>
      !request.stockableTotal.toDecimalPlaces(2).isZero() ||
      !request.total.toDecimalPlaces(2).isZero(),
  );
}

/** Weighted cost of the standing receipts of each order line, from their ledger rows. */
async function loadReceiptCosts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderItemIds: string[],
  siteIds: string[],
): Promise<Map<string, Decimal>> {
  const receiptLines = await tx.purchaseReceiptLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: { in: orderItemIds },
      ledger_transaction_id: { not: null },
      receipt: { reversed_at: null },
    },
    select: { purchase_order_item_id: true, ledger_transaction_id: true },
  });
  const bookings = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      id: { in: receiptLines.map((line) => line.ledger_transaction_id!) },
      cost_basis: { not: null },
    },
    select: { id: true, quantity: true, cost_basis: true },
  });
  const byId = new Map(bookings.map((booking) => [booking.id, booking]));
  const sums = new Map<string, { quantity: Decimal; value: Decimal }>();
  for (const line of receiptLines) {
    const booking = byId.get(line.ledger_transaction_id!);
    if (!booking?.cost_basis) continue;
    const sum = sums.get(line.purchase_order_item_id) ?? {
      quantity: ZERO,
      value: ZERO,
    };
    sums.set(line.purchase_order_item_id, {
      quantity: sum.quantity.plus(booking.quantity),
      value: sum.value.plus(booking.quantity.mul(booking.cost_basis)),
    });
  }
  return new Map(
    [...sums]
      .filter(([, sum]) => sum.quantity.gt(0))
      .map(([id, sum]) => [id, sum.value.div(sum.quantity)]),
  );
}

async function loadBilledGoods(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderItemIds: string[],
  billLegalEntityId: string | null,
): Promise<Map<string, BilledGoods>> {
  const [items, entities] = await Promise.all([
    tx.purchaseOrderItem.findMany({
      where: { tenant_id: tenantId, id: { in: orderItemIds } },
      select: {
        id: true,
        catalog_item_id: true,
        unit_cost: true,
        purchase_order: {
          select: {
            site_id: true,
            site: { select: { legal_entity_id: true } },
          },
        },
      },
    }),
    tx.legalEntity.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, freight_in_inventory_cost: true },
    }),
  ]);
  const receiptCosts = await loadReceiptCosts(
    tx,
    tenantId,
    orderItemIds,
    items.flatMap((item) => item.purchase_order.site_id ?? []),
  );
  const freight = new Map(
    entities.map((e) => [e.id, e.freight_in_inventory_cost]),
  );
  return new Map(
    items.flatMap((item) => {
      // The goods went into the stock of the order's site.
      const legalEntityId =
        item.purchase_order.site?.legal_entity_id ?? billLegalEntityId;
      if (!legalEntityId) return [];
      const info: BilledGoods = {
        legalEntityId,
        catalogItemId: item.catalog_item_id,
        receiptCost: receiptCosts.get(item.id) ?? item.unit_cost,
        freightInCost: freight.get(legalEntityId) ?? false,
      };
      return [[item.id, info] as const];
    }),
  );
}

/**
 * AUT-3275: posting a bill brings its price into the stock value. Call before `applyBilledCosts`, which overwrites
 * the order price of goods received without one.
 */
export async function revalueStockForBill(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  billLegalEntityId: string | null,
): Promise<void> {
  const lines = await tx.purchaseInvoiceLine.findMany({
    where: { tenant_id: tenantId, purchase_invoice_id: invoiceId },
  });
  const orderItemIds = lines.flatMap(
    (line) => line.purchase_order_item_id ?? [],
  );
  if (orderItemIds.length === 0) return;
  const goods = await loadBilledGoods(
    tx,
    tenantId,
    orderItemIds,
    billLegalEntityId,
  );
  await chunkedPromiseAll(
    bookedUnitDifferences(lines, goods),
    async ({ lineId, difference }) => {
      await tx.purchaseInvoiceLine.updateMany({
        where: { id: lineId, tenant_id: tenantId },
        data: { booked_unit_difference: difference },
      });
    },
    1,
  );
  await bookBillRevaluation(
    tx,
    tenantId,
    invoiceId,
    collectRevaluations(lines, goods),
  );
}

/**
 * AUT-3275: goods arriving for a posted bill take its price into the stock value. Call after the receipt's ledger
 * rows are booked.
 */
export async function revalueStockForReceipt(
  tx: Prisma.TransactionClient,
  tenantId: string,
  received: readonly ReceivedGoods[],
): Promise<void> {
  if (received.length === 0) return;
  const billed = await tx.purchaseInvoiceLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: {
        in: received.map((item) => item.purchaseOrderItemId),
      },
      purchase_invoice: BILLED_LINES_SELECT.where.purchase_invoice,
    },
    orderBy: [
      { purchase_invoice: { posting_date: 'asc' } },
      { createdAt: 'asc' },
      { id: 'asc' },
    ],
    include: { purchase_invoice: { select: { legal_entity_id: true } } },
  });
  const taken = new Map(
    received.flatMap((item) => [
      ...allocateReceivedUnits(
        billed.filter(
          (line) => line.purchase_order_item_id === item.purchaseOrderItemId,
        ),
        item,
      ),
    ]),
  );
  const bills = new Map(
    billed
      .filter((line) => taken.has(line.id))
      .map((line) => [line.purchase_invoice_id, line.purchase_invoice]),
  );
  const unitCosts = new Map(
    received.map((item) => [item.purchaseOrderItemId, item.unitCost]),
  );
  // One bill after the other: their bookings build on each other.
  await chunkedPromiseAll(
    [...bills],
    async ([invoiceId, bill]) => {
      const lines = await tx.purchaseInvoiceLine.findMany({
        where: { tenant_id: tenantId, purchase_invoice_id: invoiceId },
      });
      const goods = await loadBilledGoods(
        tx,
        tenantId,
        lines.flatMap((line) => line.purchase_order_item_id ?? []),
        bill.legal_entity_id,
      );
      goods.forEach((info, itemId) => {
        info.receiptCost = unitCosts.get(itemId) ?? null;
      });
      await bookBillRevaluation(
        tx,
        tenantId,
        invoiceId,
        collectReceiptRevaluations(lines, goods, taken),
      );
    },
    1,
  );
}
