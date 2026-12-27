import type { DeliveryTargets, PurchaseOrderItem } from "@/api/types";
import { openRemainder } from "./ReceiveQuantityInput";
import type { ReceiveQuantities } from "./receive-quantities";

/** Something arrived and nothing is open: only a surplus delivery can still be booked on it (AUT-3292). */
export function isFullLine(item: PurchaseOrderItem): boolean {
  return item.quantity_received > 0 && openRemainder(item) <= 0;
}

/** Part numbers without separators: "04E-115 561" is "04E115561". */
export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Lines of exactly this part number or EAN; failing that, the part number without separators. */
export function findScannedLines(items: PurchaseOrderItem[], code: string): PurchaseOrderItem[] {
  const text = code.trim().toUpperCase();
  if (!text) return [];
  const exact = items.filter(
    (item) => item.catalog_item?.sku.toUpperCase() === text || item.catalog_item?.ean?.toUpperCase() === text,
  );
  const plain = normalizeCode(text);
  if (exact.length > 0 || !plain) return exact;
  return items.filter((item) => normalizeCode(item.catalog_item?.sku ?? "") === plain);
}

/**
 * The line a scan counts on: the first that still expects goods, else the last open one (over-delivery).
 * Null when every matching line is delivered already.
 */
export function pickScanLine(matches: PurchaseOrderItem[], quantities: ReceiveQuantities): PurchaseOrderItem | null {
  const open = matches.filter((item) => openRemainder(item) > 0);
  return open.find((item) => openRemainder(item) > (quantities[item.id] || 0)) ?? open.at(-1) ?? null;
}

/** Search of the receive screens: part number, name or EAN. */
export function matchesQuery(item: PurchaseOrderItem, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  const plain = normalizeCode(text);
  const { sku = "", name = "", ean } = item.catalog_item ?? {};
  return (
    name.toLowerCase().includes(text) ||
    Boolean(ean?.toLowerCase().includes(text)) ||
    (plain !== "" && normalizeCode(sku).includes(plain))
  );
}

export interface TargetBin {
  /** Set only for an article's default bin; without it the receipt books to the general bin. */
  locationId?: string;
  code: string;
}

/** Where a line's goods go in the chosen warehouse (or the only one); null while that is unknown. */
export function targetBinOf(
  item: PurchaseOrderItem,
  targets: DeliveryTargets | undefined,
  warehouseId: string,
): TargetBin | null {
  const warehouse =
    targets?.warehouses.find((candidate) => candidate.warehouseId === warehouseId) ??
    (targets?.warehouses.length === 1 ? targets.warehouses[0] : undefined);
  if (!targets || !warehouse) return null;
  const bin = targets.bins.find(
    (candidate) => candidate.warehouseId === warehouse.warehouseId && candidate.catalogItemId === item.catalog_item_id,
  );
  return bin ? { locationId: bin.locationId, code: bin.code } : { code: warehouse.generalBinCode };
}
