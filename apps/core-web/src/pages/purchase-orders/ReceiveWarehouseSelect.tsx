import { useTranslation } from "react-i18next";
import type { StorageLocation } from "@/api/locations";
import { isSpecialWarehouse } from "./receive-warehouse";
import { Label } from "@/components/ui/label";
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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
      <Label htmlFor="receive-warehouse" className={REQUIRED_LABEL_CLASS}>
        {t("purchaseOrders.detail.receiveDialog.warehouse")}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="receive-warehouse" aria-required="true" className="max-sm:min-h-11">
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
