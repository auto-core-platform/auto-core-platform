import type { StorageLocation } from "@/api/locations";

const LAST_WAREHOUSE_KEY = "receive-warehouse:last";

/** Special warehouses (tire hotel, customer shelf) are never chosen automatically. */
export function isSpecialWarehouse(warehouse: Pick<StorageLocation, "code" | "name">): boolean {
  return /tire|reifen|customer|kunden/i.test(`${warehouse.code} ${warehouse.name}`);
}

export function readLastWarehouseId(): string | null {
  try {
    return window.localStorage.getItem(LAST_WAREHOUSE_KEY);
  } catch {
    return null;
  }
}

export function rememberWarehouseId(id: string): void {
  try {
    window.localStorage.setItem(LAST_WAREHOUSE_KEY, id);
  } catch {
    // storage unavailable: the default simply falls back to the general warehouse
  }
}

/** Last chosen warehouse of this site, else the only non-special one; otherwise no guess. */
export function defaultReceiveWarehouseId(
  warehouses: StorageLocation[],
  lastId: string | null,
): string {
  const last = warehouses.find((warehouse) => warehouse.id === lastId);
  if (last) return last.id;
  const general = warehouses.filter((warehouse) => !isSpecialWarehouse(warehouse));
  return general.length === 1 ? general[0].id : "";
}
