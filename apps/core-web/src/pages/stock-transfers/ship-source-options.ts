import type { InventoryStockByLocation } from "@/api/types";

export interface ShipSourceOption {
  locationId: string;
  code: string;
  name: string;
  /** Available quantity (on hand minus reserved); null for a preset bin the stock list does not know. */
  available: number | null;
}

/** Bins that hold available stock of the article, largest quantity first. */
export function buildShipSourceOptions(
  stocks: InventoryStockByLocation[],
): ShipSourceOption[] {
  return stocks
    .map((stock) => ({
      locationId: stock.location_id,
      code: stock.location_code,
      name: stock.location_name,
      available: stock.quantity_on_hand - stock.quantity_reserved,
    }))
    .filter((option) => option.available > 0)
    .sort(
      (a, b) =>
        (b.available ?? 0) - (a.available ?? 0) || a.code.localeCompare(b.code),
    );
}

/** The article's default bin when it holds stock, else the only bin, else the one with the most stock. */
export function pickDefaultShipSource(
  options: ShipSourceOption[],
  defaultLocationIds: string[],
): string | null {
  const preferred = options.find((option) =>
    defaultLocationIds.includes(option.locationId),
  );
  return (preferred ?? options[0])?.locationId ?? null;
}
