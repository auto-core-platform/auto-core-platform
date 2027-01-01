import { PurchaseCostType } from '@prisma/client';

export const PURCHASE_COST_TYPES = Object.values(PurchaseCostType);

type CostTypeLine = {
  purchaseOrderItemId?: string;
  vehiclePurchaseId?: string | null;
  costType?: PurchaseCostType | null;
};

function costTypeOf(
  item: CostTypeLine,
  supplierDefault: PurchaseCostType | null,
): PurchaseCostType | null {
  if (item.purchaseOrderItemId) return PurchaseCostType.PARTS;
  if (item.vehiclePurchaseId) return null;
  return item.costType === undefined ? supplierDefault : item.costType;
}

/**
 * AUT-3274: a line of a purchase order is always parts; a line without a choice
 * takes the supplier's default. An explicit null stays "no cost type". A line that
 * names a car goes to vehicle stock and has none (AUT-4881).
 */
export function withCostTypes<T extends CostTypeLine>(
  items: T[],
  supplierDefault: PurchaseCostType | null,
): T[] {
  return items.map((item) => ({
    ...item,
    costType: costTypeOf(item, supplierDefault),
  }));
}
