import { Input } from "@/components/ui/input";
import { fieldInvalidProps } from "@/components/ui/field-error";
import { QuantityErrorMessage } from "./QuantityError";
import type { QuantityError } from "./quantity-input";

/** Open quantity of a PO line, rounded to the 3 decimals the input accepts (avoids 0.3 - 0.1 = 0.19999999999999998). */
export function openRemainder(item: { quantity: number; quantity_received: number }): number {
  return Math.round((item.quantity - item.quantity_received) * 1000) / 1000;
}

/** Quantity field of the receive dialog; a quantity above the open remainder is settled by the over-delivery choice. */
export function ReceiveQuantityInput({
  id,
  value,
  label,
  error,
  onChange,
}: {
  id: string;
  value: string;
  label: string;
  error: QuantityError | null;
  onChange: (text: string) => void;
}) {
  return (
    <div className="space-y-1">
      <Input
        type="text"
        inputMode="decimal"
        aria-label={label}
        className="text-right min-h-11"
        placeholder="0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...fieldInvalidProps(id, error)}
      />
      <QuantityErrorMessage id={id} error={error} className="text-right" />
    </div>
  );
}
