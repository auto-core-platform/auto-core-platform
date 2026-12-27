import { Prisma, PurchaseCostType, PurchasePriceChoice } from '@prisma/client';
import type { RevaluationRequest } from '../inventory/inventory-revaluation.js';
import { bookBillRevaluation } from '../inventory/inventory-revaluation.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);

export type BilledLine = {
  purchase_order_item_id: string | null;
  quantity: Decimal;
  shortage_quantity: Decimal;
  unit_price: Decimal;
  price_choice: PurchasePriceChoice | null;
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

/** Price per unit above (or below) the booked one. A complained price is not the cost of the goods. */
function priceDifference(line: BilledLine, cost: Decimal | null): Decimal {
  if (cost === null) return ZERO;
  const difference = line.unit_price.minus(cost);
  const complained =
    line.price_choice === PurchasePriceChoice.COMPLAINT && difference.gt(0);
  return complained ? ZERO : difference;
}

/**
 * Per legal entity and article what the bill changes: the price difference of the delivered units plus, where the
 * legal entity says so, its share of the freight by goods value. Freight of a bill without goods stays expense.
 */
export function collectRevaluations(
  lines: readonly BilledLine[],
  goods: ReadonlyMap<string, BilledGoods>,
): RevaluationRequest[] {
  const goodsLines = lines.flatMap((line) => {
    const info = goods.get(line.purchase_order_item_id ?? '');
    return info && line.quantity.gt(0) ? [{ line, info }] : [];
  });
  const goodsValue = goodsLines.reduce(
    (sum, { line }) => sum.plus(net(line)),
    ZERO,
  );
  const freight = lines
    .filter(
      (line) =>
        !line.purchase_order_item_id &&
        line.cost_type === PurchaseCostType.FREIGHT,
    )
    .reduce((sum, line) => sum.plus(net(line)), ZERO);

  const requests = new Map<string, RevaluationRequest>();
  for (const { line, info } of goodsLines) {
    const delivered = Decimal.max(
      line.quantity.minus(line.shortage_quantity),
      0,
    );
    const share =
      info.freightInCost && goodsValue.gt(0)
        ? freight.mul(net(line)).div(goodsValue)
        : ZERO;
    const price = priceDifference(line, info.receiptCost).mul(delivered);
    const key = `${info.legalEntityId}:${info.catalogItemId}`;
    const request = requests.get(key) ?? {
      legalEntityId: info.legalEntityId,
      catalogItemId: info.catalogItemId,
      units: ZERO,
      stockableTotal: ZERO,
      total: ZERO,
    };
    requests.set(key, {
      ...request,
      units: request.units.plus(delivered),
      stockableTotal: request.stockableTotal
        .plus(price)
        .plus(share.mul(delivered).div(line.quantity)),
      total: request.total.plus(price).plus(share),
    });
  }
  return [...requests.values()].filter(
    (request) => !request.total.toDecimalPlaces(2).isZero(),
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
  await bookBillRevaluation(
    tx,
    tenantId,
    invoiceId,
    collectRevaluations(lines, goods),
  );
}
