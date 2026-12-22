import type { PurchaseOrder, PurchaseReceipt } from "@/api/types";

/** "4 × BRK-001, 2 × OF-100": what a receipt booked. */
export function receiptQuantitiesLabel(receipt: PurchaseReceipt, po: PurchaseOrder): string {
  return receipt.lines
    .map((line) => {
      const item = po.items.find((candidate) => candidate.id === line.purchase_order_item_id);
      return `${line.quantity} × ${item?.catalog_item?.sku ?? line.purchase_order_item_id}`;
    })
    .join(", ");
}
