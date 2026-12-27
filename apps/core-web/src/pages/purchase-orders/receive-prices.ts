import { useState } from "react";
import type { PurchaseOrderItem } from "@/api/types";
import { parseEuroInput } from "@/lib/euro-input";

/** Server cap of a line price (PURCHASE_ORDER_UNIT_COST_TOO_LARGE). */
const MAX_UNIT_COST = 99999.99;

/** Price typed per line; a line without an entry shows the order price. */
export type ReceivePriceTexts = Record<string, string>;

export function orderPriceText(item: PurchaseOrderItem): string {
  return item.unit_cost == null ? "" : String(Number(item.unit_cost)).replace(".", ",");
}

/** `unitCost` is set only when the typed price differs from the order line; empty keeps the order price. */
export function readReceivePrice(
  item: PurchaseOrderItem,
  text: string | undefined,
): { unitCost?: number; invalid: boolean } {
  if (text === undefined || text.trim() === "") return { invalid: false };
  const value = parseEuroInput(text);
  if (value === null || value < 0 || value > MAX_UNIT_COST) return { invalid: true };
  const unchanged = item.unit_cost != null && value === Number(item.unit_cost);
  return unchanged ? { invalid: false } : { unitCost: value, invalid: false };
}

/** The delivery prices of one receive dialog (AUT-3291). */
export function useReceivePrices(items: PurchaseOrderItem[]) {
  const [texts, setTexts] = useState<ReceivePriceTexts>({});
  const read = (item: PurchaseOrderItem) => readReceivePrice(item, texts[item.id]);
  return {
    texts,
    setPrice: (itemId: string, text: string) => setTexts((prev) => ({ ...prev, [itemId]: text })),
    reset: () => setTexts({}),
    /** Only lines that are received now can block the receipt. */
    invalid: (quantities: Record<string, number>) =>
      items.some((item) => (quantities[item.id] ?? 0) > 0 && read(item).invalid),
    priceFields: (itemId: string) => {
      const item = items.find((candidate) => candidate.id === itemId);
      const unitCost = item ? read(item).unitCost : undefined;
      return unitCost === undefined ? {} : { unitCost };
    },
    /** The lines as they will be priced, for the "without cost" notice. */
    priced: () =>
      items.map((item) => {
        const { unitCost } = read(item);
        return { unit_cost: unitCost === undefined ? item.unit_cost : String(unitCost) };
      }),
  };
}
