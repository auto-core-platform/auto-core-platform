import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useUpdatePOItem } from "@/api/purchase-orders";
import type { PurchaseOrderItem } from "@/api/types";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/error-utils";
import { parseDecimalInput } from "@/lib/decimal-input";
import { formatCurrency } from "@/lib/utils";

export function UnitCostCell({
  orderId,
  item,
  editable,
}: {
  orderId: string;
  item: PurchaseOrderItem;
  editable: boolean;
}) {
  const { t } = useTranslation("finance");
  const updateItem = useUpdatePOItem();
  const [draft, setDraft] = useState<string | null>(null);
  const settled = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isEditing = draft !== null;

  useEffect(() => {
    if (!isEditing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isEditing]);

  const costMissing = item.unit_cost === null || item.unit_cost === undefined;
  const label = costMissing ? t("purchaseOrders.detail.unitCostMissing") : formatCurrency(item.unit_cost);

  const labelClass = costMissing ? "font-medium text-warning" : undefined;

  if (!editable) return <span className={labelClass}>{label}</span>;

  if (item.quantity_received > 0) {
    return (
      <span className="inline-flex items-center justify-end gap-1" data-testid="po-cost-locked">
        {label}
        <InfoHint label={t("purchaseOrders.detail.editCost")} data-testid="po-cost-locked-hint">
          {t("purchaseOrders.detail.costLockedReceived")}
        </InfoHint>
      </span>
    );
  }

  const close = () => {
    settled.current = true;
    setDraft(null);
  };

  const commit = (fromBlur = false) => {
    if (settled.current || draft === null) return;
    const value = parseDecimalInput(draft);
    if (value === null || value < 0) {
      if (fromBlur) {
        close();
        return;
      }
      toast.error(t("purchaseOrders.detail.toast.invalidCost"), {
        description: t("purchaseOrders.detail.toast.invalidCostHint"),
      });
      return;
    }
    close();
    if (item.unit_cost != null && value === Number(item.unit_cost)) return;
    updateItem.mutate(
      { orderId, itemId: item.id, updates: { unitCost: value } },
      {
        onSuccess: () => toast.success(t("purchaseOrders.detail.toast.costUpdated")),
        onError: (error) =>
          toast.error(getErrorMessage(error, t("purchaseOrders.detail.toast.updateCostFailed"))),
      },
    );
  };

  if (draft !== null) {
    return (
      <Input
        ref={inputRef}
        inputMode="decimal"
        aria-label={t("purchaseOrders.detail.editCost")}
        value={draft}
        aria-invalid={parseDecimalInput(draft) === null || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          else if (e.key === "Escape") close();
        }}
        className="ml-auto h-11 w-28 text-right"
      />
    );
  }

  return (
    <button
      type="button"
      aria-label={`${t("purchaseOrders.detail.editCost")}: ${label}`}
      onClick={() => {
        settled.current = false;
        setDraft(item.unit_cost == null ? "" : String(Number(item.unit_cost)).replace(".", ","));
      }}
      className={`inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-end hover:text-primary ${labelClass ?? ""}`}
    >
      {label}
    </button>
  );
}
