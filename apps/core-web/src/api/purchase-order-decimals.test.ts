import { describe, expect, it } from "vitest";
import { normalizePurchaseOrderDecimals } from "./purchase-order-decimals";
import type { PurchaseOrder } from "./types";

function po(quantity: unknown, received: unknown): PurchaseOrder {
  return { id: "po-1", items: [{ id: "i1", quantity, quantity_received: received }] } as unknown as PurchaseOrder;
}

describe("normalizePurchaseOrderDecimals", () => {
  it("converts Decimal strings so 5 + 3 sums to 8, not 53", () => {
    const item = normalizePurchaseOrderDecimals(po("5", "0")).items[0];
    expect(item.quantity + 3).toBe(8);
    expect(item.quantity_received).toBe(0);
    expect(item.quantity_received === 0).toBe(true);
  });

  it("handles fractional values and keeps numbers", () => {
    expect(normalizePurchaseOrderDecimals(po("12", "6.5")).items[0].quantity_received).toBe(6.5);
    expect(normalizePurchaseOrderDecimals(po(12, 0)).items[0].quantity).toBe(12);
  });
});
