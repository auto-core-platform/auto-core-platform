import { useTranslation } from "react-i18next";
import type { StorageLocation } from "@/api/locations";
import { isSpecialWarehouse } from "./receive-warehouse";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Warehouses of the active site; a receipt needs an explicit choice once there are several. */
export function warehousesOf(locations: StorageLocation[] | undefined): StorageLocation[] {
  return (locations ?? []).filter((location) => location.type === "warehouse");
}

export function ReceiveWarehouseSelect({
  warehouses,
  value,
  onChange,
}: {
  warehouses: StorageLocation[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation("finance");
  if (warehouses.length < 2) return null;
  return (
    <div className="grid gap-2 pt-4">
      <Label htmlFor="receive-warehouse">
        {t("purchaseOrders.detail.receiveDialog.warehouse")}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="receive-warehouse" className="max-sm:min-h-11">
          <SelectValue placeholder={t("purchaseOrders.detail.receiveDialog.warehousePlaceholder")} />
        </SelectTrigger>
        <SelectContent>
          {warehouses.map((warehouse) => (
            <SelectItem key={warehouse.id} value={warehouse.id}>
              {warehouse.code} · {warehouse.name}
              {isSpecialWarehouse(warehouse)
                ? ` · ${t("purchaseOrders.detail.receiveDialog.warehouseSpecial")}`
                : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
