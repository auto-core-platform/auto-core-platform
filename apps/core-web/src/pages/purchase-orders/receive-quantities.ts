import type { PurchaseOrderItem } from "@/api/types";

export type ReceiveQuantities = Record<string, number>;

export function remainingOf(item: PurchaseOrderItem): number {
  return item.quantity - item.quantity_received;
}

/** Every open line mapped to its remaining quantity. */
export function allRemaining(items: PurchaseOrderItem[]): ReceiveQuantities {
  const result: ReceiveQuantities = {};
  for (const item of items) {
    const remaining = remainingOf(item);
    if (remaining > 0) result[item.id] = remaining;
  }
  return result;
}

export function hasReceiveQuantity(quantities: ReceiveQuantities): boolean {
  return Object.values(quantities).some((qty) => qty > 0);
}
