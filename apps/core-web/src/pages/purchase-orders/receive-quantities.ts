import type { PurchaseOrderItem } from "@/api/types";
import { formatQuantityInput } from "@/lib/format";
import { openRemainder } from "./ReceiveQuantityInput";
import { checkQuantity, parseQuantityInput, type QuantityError } from "./quantity-input";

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

/** Texts typed into the receive dialog, by line id. */
export type ReceiveTexts = Record<string, string>;

/** "Receive all" and "take rest" fill the fields in the same notation a user types. */
export function quantityTexts(quantities: ReceiveQuantities): ReceiveTexts {
  return Object.fromEntries(Object.entries(quantities).map(([id, qty]) => [id, formatQuantityInput(qty)]));
}

/** One receive field: empty or zero books nothing (0); an unaccepted text is NaN so it blocks the receipt. */
export function readReceiveQuantity(
  item: PurchaseOrderItem,
  text: string,
): { quantity: number; error: QuantityError | null } {
  if (text.trim() === "" || parseQuantityInput(text) === 0) return { quantity: 0, error: null };
  const { value, error } = checkQuantity(text, item.catalog_item?.unit, openRemainder(item));
  return { quantity: value ?? Number.NaN, error };
}

export function readReceiveQuantities(items: PurchaseOrderItem[], texts: ReceiveTexts): ReceiveQuantities {
  return Object.fromEntries(items.map((item) => [item.id, readReceiveQuantity(item, texts[item.id] ?? "").quantity]));
}

export function hasInvalidQuantity(quantities: ReceiveQuantities): boolean {
  return Object.values(quantities).some(Number.isNaN);
}

export function hasReceiveQuantity(quantities: ReceiveQuantities): boolean {
  return Object.values(quantities).some((qty) => qty > 0);
}

/** Name of a line for the accessible label of its quantity field: SKU, else item name, else the fallback. */
export function lineQuantityName(
  item: Pick<PurchaseOrderItem, "catalog_item">,
  fallback: string,
): string {
  return item.catalog_item?.sku || item.catalog_item?.name || fallback;
}
