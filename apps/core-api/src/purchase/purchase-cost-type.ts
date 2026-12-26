import { PurchaseCostType } from '@prisma/client';

export const PURCHASE_COST_TYPES = Object.values(PurchaseCostType);

type CostTypeLine = {
  purchaseOrderItemId?: string;
  costType?: PurchaseCostType | null;
};

/**
 * AUT-3274: a line of a purchase order is always parts; a line without a choice
 * takes the supplier's default. An explicit null stays "no cost type".
 */
export function withCostTypes<T extends CostTypeLine>(
  items: T[],
  supplierDefault: PurchaseCostType | null,
): T[] {
  return items.map((item) => ({
    ...item,
    costType: item.purchaseOrderItemId
      ? PurchaseCostType.PARTS
      : item.costType === undefined
        ? supplierDefault
        : item.costType,
  }));
}
