import { describe, expect, it } from "vitest";
import type { PurchaseOrder, PurchaseReceipt } from "@/api/types";
import { receiptQuantitiesLabel } from "./receipt-labels";

describe("receiptQuantitiesLabel", () => {
  it("AUT-3292: names a line split between job and surplus once, with the sum", () => {
    const po = { items: [{ id: "item-1", catalog_item: { sku: "BRK-001" } }] } as unknown as PurchaseOrder;
    const receipt = {
      lines: [
        { purchase_order_item_id: "item-1", quantity: 4 },
        { purchase_order_item_id: "item-1", quantity: 1 },
      ],
    } as unknown as PurchaseReceipt;

    expect(receiptQuantitiesLabel(receipt, po)).toBe("5 × BRK-001");
  });
});
