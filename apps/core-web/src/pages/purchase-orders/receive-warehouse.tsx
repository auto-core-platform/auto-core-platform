import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocations } from "@/api/locations";
import type { StorageLocation } from "@/api/locations";

/** Warehouses of the active site; a receipt needs an explicit choice once there are several. */
function warehousesOf(locations: StorageLocation[] | undefined): StorageLocation[] {
  return (locations ?? []).filter((location) => location.type === "warehouse");
}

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

/** Last chosen general warehouse, else the only non-special one; otherwise no guess. */
export function defaultReceiveWarehouseId(
  warehouses: StorageLocation[],
  lastId: string | null,
): string {
  const last = warehouses.find((warehouse) => warehouse.id === lastId);
  if (last && !isSpecialWarehouse(last)) return last.id;
  const general = warehouses.filter((warehouse) => !isSpecialWarehouse(warehouse));
  return general.length === 1 ? general[0].id : "";
}

export function useReceiveWarehouse(open: boolean) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const locations = useLocations({ enabled: open });
  const warehouses = warehousesOf(locations.data);
  const warehouseId = chosenId ?? defaultReceiveWarehouseId(warehouses, readLastWarehouseId());
  const setWarehouseId = (id: string) => {
    setChosenId(id);
    rememberWarehouseId(id);
  };
  return {
    locations,
    warehouses,
    needsWarehouse: warehouses.length > 1,
    warehouseId,
    setWarehouseId,
  };
}

/** Why the confirm button is locked. */
export function ReceiveBlockedReason({
  hasQuantity,
  missingWarehouse,
}: {
  hasQuantity: boolean;
  missingWarehouse: boolean;
}) {
  const { t } = useTranslation("finance");
  if (hasQuantity && !missingWarehouse) return null;
  return (
    <p className="text-sm text-muted-foreground sm:mr-auto sm:self-center">
      {hasQuantity
        ? t("purchaseOrders.detail.receiveDialog.warehouseRequired")
        : t("purchaseOrders.detail.receiveDialog.quantityRequired")}
    </p>
  );
}
