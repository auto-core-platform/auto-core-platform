import { useId } from "react";
import { useTranslation } from "react-i18next";
import { formatQuantity } from "@/lib/format";
import { Input } from "@/components/ui/input";

/** Open quantity of a PO line, rounded to the 3 decimals the input accepts (avoids 0.3 - 0.1 = 0.19999999999999998). */
export function openRemainder(item: { quantity: number; quantity_received: number }): number {
  return Math.round((item.quantity - item.quantity_received) * 1000) / 1000;
}

/** True when the entered quantity is more than the open remainder of the line. */
export function exceedsRemaining(quantity: number | undefined, remaining: number): boolean {
  return (quantity ?? 0) > remaining;
}

export function ReceiveQuantityInput({
  value,
  remaining,
  onChange,
}: {
  value: number | undefined;
  remaining: number;
  onChange: (quantity: number) => void;
}) {
  const { t } = useTranslation("finance");
  const errorId = useId();
  const invalid = exceedsRemaining(value, remaining);

  return (
    <div className="space-y-1">
      <Input
        type="number"
        min="0"
        max={remaining}
        step="0.001"
        className="text-right max-sm:min-h-11"
        placeholder="0"
        value={value || ""}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      />
      {invalid ? (
        <p id={errorId} role="alert" className="text-right text-xs text-destructive">
          {t("purchaseOrders.detail.receiveDialog.maxRemaining", { remaining: formatQuantity(remaining) })}
        </p>
      ) : null}
    </div>
  );
}
