import type { PurchaseOrderItem } from "@/api/types";
import { openRemainder } from "./ReceiveQuantityInput";

export type ReceiveQuantities = Record<string, number>;

/** Every open line mapped to its remaining quantity. */
export function allRemaining(items: PurchaseOrderItem[]): ReceiveQuantities {
  const result: ReceiveQuantities = {};
  for (const item of items) {
    const remaining = openRemainder(item);
    if (remaining > 0) result[item.id] = remaining;
  }
  return result;
}

export function hasReceiveQuantity(quantities: ReceiveQuantities): boolean {
  return Object.values(quantities).some((qty) => qty > 0);
}
