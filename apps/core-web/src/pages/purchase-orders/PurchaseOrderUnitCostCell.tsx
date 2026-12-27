import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useUpdatePOItem } from "@/api/purchase-orders";
import type { PurchaseOrderItem } from "@/api/types";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/error-utils";
import { formatUnitPrice, hasTooManyPriceDecimals, parseUnitPrice } from "@/lib/unit-price";
import { FieldError, fieldInvalidProps } from "@/components/ui/field-error";

type UnitCostCellProps = {
  orderId: string;
  item: PurchaseOrderItem;
  editable: boolean;
};

function UnitCostDraft({
  inputRef,
  itemId,
  draft,
  onDraft,
  onCommit,
  onCancel,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  itemId: string;
  draft: string;
  onDraft: (text: string) => void;
  onCommit: (fromBlur?: boolean) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const errorId = `po-cost-error-${itemId}`;
  const precisionError = hasTooManyPriceDecimals(draft) ? tCommon("inputErrors.unitPriceDecimals") : null;
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Input
        ref={inputRef}
        inputMode="decimal"
        aria-label={t("purchaseOrders.detail.editCost")}
        value={draft}
        {...fieldInvalidProps(errorId, precisionError)}
        aria-invalid={parseUnitPrice(draft) === null || undefined}
        onChange={(e) => onDraft(e.target.value)}
        onBlur={() => onCommit(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onCommit();
          else if (e.key === "Escape") onCancel();
        }}
        className="ml-auto h-11 w-28 text-right"
      />
      <FieldError id={errorId} message={precisionError} />
    </span>
  );
}

/** A cost taken over without a price on the delivery note stays marked until the supplier bill sets it (AUT-4595). */
export function UnitCostCell(props: UnitCostCellProps) {
  const { t } = useTranslation("finance");
  if (!props.item.cost_estimated) return <UnitCostValue {...props} />;
  return (
    <span className="inline-flex flex-col items-end">
      <UnitCostValue {...props} />
      <span className="text-xs text-warning">{t("purchaseOrders.withoutOrder.estimated")}</span>
    </span>
  );
}

/** A price booked with a receipt stays; a missing one can still be added (AUT-3291). */
function isCostLocked(item: PurchaseOrderItem): boolean {
  return item.quantity_received > 0 && item.unit_cost != null;
}

function UnitCostValue({
  orderId,
  item,
  editable,
}: UnitCostCellProps) {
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
  const label = costMissing ? t("purchaseOrders.detail.unitCostMissing") : formatUnitPrice(item.unit_cost);

  const labelClass = costMissing ? "font-medium text-warning" : undefined;

  if (!editable) return <span className={labelClass}>{label}</span>;

  if (isCostLocked(item)) {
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
    const value = parseUnitPrice(draft);
    if (value === null || value < 0) {
      // Too many decimals keep the field open with its error, so nothing is dropped unnoticed.
      if (hasTooManyPriceDecimals(draft)) return;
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
      <UnitCostDraft
        inputRef={inputRef}
        itemId={item.id}
        draft={draft}
        onDraft={setDraft}
        onCommit={commit}
        onCancel={close}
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
