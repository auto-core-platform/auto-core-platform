import type { PurchaseOrderItem } from "@/api/types";

/* No imports from pages here: the action registry is part of the startup bundle. */

export function openRemainder(item: { quantity: number; quantity_received: number }): number {
  return Math.round((item.quantity - item.quantity_received) * 1000) / 1000;
}

/** Whether "Replace part" is offered for a line of this order. */
export function canReplaceLine(status: string, item: PurchaseOrderItem): boolean {
  return status !== "COMPLETED" && status !== "CANCELLED" && openRemainder(item) > 0;
}

/** A replaced line or its replacement keeps its quantity and cannot be deleted (undo first). */
export function hasReplacement(item: PurchaseOrderItem): boolean {
  return Boolean(item.replaced_by?.length || item.replaces?.length);
}

/** A replacement taken back after its receipt was reversed leaves its line with nothing on it. */
export function isEmptiedLine(item: PurchaseOrderItem): boolean {
  return item.quantity === 0 && (item.quantity_replaced ?? 0) === 0 && item.quantity_received === 0;
}

/** The replacements of a line that can still be undone: nothing of the new part arrived or changed. */
export function undoableReplacements(status: string, item: PurchaseOrderItem): string[] {
  if (status === "CANCELLED" || item.quantity_received > 0 || (item.quantity_replaced ?? 0) > 0) return [];
  return [...new Set((item.replaces ?? []).map((link) => link.replacementId))];
}
