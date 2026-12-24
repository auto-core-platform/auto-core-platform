import { parseGermanQuantity } from "@/lib/german-quantity";

type SiteStock = { catalog_item_id: string; quantity_available: number };

/** Available quantity per catalog item; undefined while the stock is unknown. */
export function availabilityByItem(
  stocks: SiteStock[] | undefined,
): Map<string, number> | undefined {
  return stocks
    ? new Map(
        stocks.map((stock) => [
          stock.catalog_item_id,
          stock.quantity_available,
        ]),
      )
    : undefined;
}

/** Parts with stock at the source first; parts keep the search order within each group. */
export function sortByAvailability<T extends { id: string }>(
  items: T[],
  available: Map<string, number> | undefined,
): T[] {
  if (!available) return items;
  const hasStock = (item: T) => ((available.get(item.id) ?? 0) > 0 ? 0 : 1);
  return [...items].sort((a, b) => hasStock(a) - hasStock(b));
}

/** True when the entered quantity is a positive number above the known available stock. */
export function exceedsAvailable(
  requestedQty: string,
  available: number | undefined,
): boolean {
  if (available === undefined) return false;
  const qty = parseGermanQuantity(requestedQty);
  return Number.isFinite(qty) && qty > available;
}
