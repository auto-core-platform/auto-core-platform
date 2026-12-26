import type { PurchaseOrder } from "./types";

/** The API serializes Prisma Decimals as strings ("5"); the UI does arithmetic on them. */
function toQuantity(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizePurchaseOrderDecimals(po: PurchaseOrder): PurchaseOrder {
  return {
    ...po,
    items: (po.items ?? []).map((item) => ({
      ...item,
      quantity: toQuantity(item.quantity),
      quantity_received: toQuantity(item.quantity_received),
      quantity_replaced: toQuantity(item.quantity_replaced),
    })),
  };
}
