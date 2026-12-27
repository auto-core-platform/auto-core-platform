import { Prisma } from '@prisma/client';
import { recordPurchaseItemAudit } from './purchase-order-audit.helpers.js';
import type { ValidatedAggregatedReceiptItem } from './purchase-receipt.helpers.js';

import Decimal = Prisma.Decimal;

type Cost = Decimal | number | null | undefined;

/** AUT-3291: the price of this delivery; without one the order line's price applies. */
export function deliveryUnitCost(
  orderCost: Decimal | null,
  unitCost: number | undefined,
): Decimal | null {
  return unitCost === undefined ? orderCost : new Decimal(unitCost);
}

/** The tote keeps one cost: the average of what it holds and what arrives. */
export function stagedToteCost(
  staged: { quantity: Cost; cost: Cost },
  quantity: Decimal,
  cost: Decimal,
): Decimal {
  const held = new Decimal(staged.quantity ?? 0);
  return new Decimal(staged.cost ?? cost)
    .mul(held)
    .add(cost.mul(quantity))
    .div(held.add(quantity))
    .toDecimalPlaces(2);
}

/** Takes a reversed delivery out of the average again; null when the average stays as it is. */
export function unstagedToteCost(
  staged: { quantity: Cost; cost: Cost },
  quantity: Decimal,
  cost: Cost,
): Decimal | null {
  if (staged.cost == null || cost == null) return null;
  const left = new Decimal(staged.quantity ?? 0).sub(quantity);
  if (left.lte(0)) return null;
  const value = new Decimal(staged.cost)
    .mul(staged.quantity ?? 0)
    .sub(new Decimal(cost).mul(quantity));
  const average = Decimal.max(value.div(left), 0).toDecimalPlaces(2);
  return average.eq(staged.cost) ? null : average;
}

/** Average cost of reversed scanner parts; null when one of them was unpriced. */
export function partsUnitCost(
  parts: ReadonlyArray<{
    quantity: Decimal;
    receipt: { unitCost: Decimal | null };
  }>,
): Decimal | null {
  let value = new Decimal(0);
  let quantity = new Decimal(0);
  for (const part of parts) {
    if (part.receipt.unitCost === null) return null;
    value = value.add(part.quantity.mul(part.receipt.unitCost));
    quantity = quantity.add(part.quantity);
  }
  return quantity.gt(0) ? value.div(quantity) : null;
}

/** A delivery priced unlike the order line appears in the order history; the line keeps the ordered price. */
export async function recordDeliveryPrices(
  tx: Prisma.TransactionClient,
  items: ValidatedAggregatedReceiptItem[],
): Promise<void> {
  for (const { poItem, received } of items) {
    const ordered = poItem.unit_cost;
    if (received.unitCost === undefined || ordered === null) continue;
    if (new Decimal(ordered).eq(received.unitCost)) continue;
    await recordPurchaseItemAudit(tx, poItem.id, {
      before: { delivery_unit_cost: Number(ordered) },
      after: { delivery_unit_cost: received.unitCost },
    });
  }
}
