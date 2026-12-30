import type { PurchaseOrder, PurchaseReceipt } from "@/api/types";
import { formatQuantity } from "@/lib/format";

/** "4 × BRK-001, 2 × OF-100": what a receipt booked. */
export function receiptQuantitiesLabel(receipt: PurchaseReceipt, po: PurchaseOrder): string {
  // A line split between job and surplus has two receipt lines: the member sees one sum.
  const quantities = new Map<string, number>();
  for (const line of receipt.lines) {
    const sum = (quantities.get(line.purchase_order_item_id) ?? 0) + line.quantity;
    quantities.set(line.purchase_order_item_id, Math.round(sum * 1000) / 1000);
  }
  return [...quantities]
    .map(([itemId, quantity]) => {
      const item = po.items.find((candidate) => candidate.id === itemId);
      return `${formatQuantity(quantity)} × ${item?.catalog_item?.sku ?? itemId}`;
    })
    .join(", ");
}

/** Date, delivery note, quantities, who: side by side only where the card is wide enough. */
export const RECEIPT_COLUMNS = "@min-[36rem]/receipts:grid-cols-[7rem_1fr_1fr_10rem] @min-[36rem]/receipts:gap-x-4";
