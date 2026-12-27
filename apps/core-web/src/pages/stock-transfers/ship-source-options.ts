import { formatQuantityInput } from '@/lib/format';
import { parseGermanQuantity } from '@/lib/german-quantity';
import type { InventoryStockByLocation } from "@/api/types";

export interface ShipSourceOption {
  locationId: string;
  code: string;
  name: string;
  /** Available quantity (on hand minus reserved); null for a preset bin the stock list does not know. */
  available: number | null;
}

/** AUT-3548: what this transfer reserved itself stays shippable for it. */
function heldBy(stock: InventoryStockByLocation, transferId: string): number {
  return stock.transfer_reservations?.find((hold) => hold.transfer_id === transferId)?.quantity ?? 0;
}

/** Bins (only those: the server rejects any other source) that hold available stock of the article, largest first. */
export function buildShipSourceOptions(
  stocks: InventoryStockByLocation[],
  binIds: ReadonlySet<string>,
  transferId: string,
): ShipSourceOption[] {
  return stocks
    .filter((stock) => binIds.has(stock.location_id))
    .map((stock) => ({
      locationId: stock.location_id,
      code: stock.location_code,
      name: stock.location_name,
      available:
        stock.quantity_on_hand - stock.quantity_reserved + heldBy(stock, transferId),
    }))
    .filter((option) => option.available > 0)
    .sort(
      (a, b) =>
        (b.available ?? 0) - (a.available ?? 0) || a.code.localeCompare(b.code),
    );
}

/**
 * One bin to preset: the article's default bin when it covers `needed`, else the fullest bin that does;
 * without such a bin the default bin when it holds stock, else the one with the most stock.
 */
export function pickDefaultShipSource(
  options: ShipSourceOption[],
  defaultLocationIds: string[],
  needed = 0,
): string | null {
  const isDefault = (option: ShipSourceOption) =>
    defaultLocationIds.includes(option.locationId);
  const covering = options.filter((option) => (option.available ?? 0) >= needed);
  const pool = covering.length > 0 ? covering : options;
  return (pool.find(isDefault) ?? pool[0])?.locationId ?? null;
}

/** One row of a line that ships from several bins; the quantity is the typed text. */
export interface SplitRow {
  locationId: string;
  quantity: string;
}

/** Quantities carry at most 3 decimals: add them as integers so 0.1 + 0.2 equals 0.3. */
const toMilli = (value: number) => Math.round(value * 1000);

/** A row holds typed text ("1.200" = 1200); quantities from the API are plain decimals and never go through here. */
const rowMilli = (row: SplitRow) => toMilli(parseGermanQuantity(row.quantity));

export function splitAssigned(rows: SplitRow[]): number {
  return rows.reduce((sum, row) => sum + (rowMilli(row) || 0), 0) / 1000;
}

/** Every bin named once with a positive quantity, adding up to the approved one; a preset bin is part of it. */
export function isSplitValid(
  rows: SplitRow[],
  approved: string | number,
  presetLocationId: string | null,
): boolean {
  const ids = new Set(rows.map((row) => row.locationId).filter(Boolean));
  return (
    ids.size === rows.length &&
    (!presetLocationId || ids.has(presetLocationId)) &&
    rows.every((row) => rowMilli(row) > 0) &&
    toMilli(splitAssigned(rows)) === toMilli(Number(approved))
  );
}

/** The fewest bins (preset first, then fullest) filled until `needed` is reached. */
function fillBins(
  options: ShipSourceOption[],
  needed: number,
  presetLocationId: string | null,
): SplitRow[] {
  const preset = options.filter((option) => option.locationId === presetLocationId);
  const others = options.filter((option) => option.locationId !== presetLocationId);
  const rows: SplitRow[] = [];
  let open = toMilli(needed);
  for (const option of [...preset, ...others]) {
    const take = Math.min(open, toMilli(option.available ?? 0));
    if (take <= 0) continue;
    rows.push({ locationId: option.locationId, quantity: formatQuantityInput(take / 1000) });
    open -= take;
  }
  return open > 0 ? [] : rows;
}

/**
 * The split to propose: only when one bin is not enough and the bins together hold `needed`.
 * With a preset bin that bin is used first; without stock in it there is nothing to propose.
 */
export function suggestShipSplit(
  options: ShipSourceOption[],
  needed: number,
  presetLocationId: string | null,
): SplitRow[] | null {
  if (presetLocationId) {
    const held = options.find((option) => option.locationId === presetLocationId);
    if (!held || (held.available ?? 0) <= 0) return null;
  }
  const rows = fillBins(options, needed, presetLocationId);
  return rows.length > 1 ? rows : null;
}
