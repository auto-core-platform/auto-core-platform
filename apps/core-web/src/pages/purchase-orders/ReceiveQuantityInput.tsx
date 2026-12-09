import { Input } from "@/components/ui/input";

/** Open quantity of a PO line, rounded to the 3 decimals the input accepts (avoids 0.3 - 0.1 = 0.19999999999999998). */
export function openRemainder(item: { quantity: number; quantity_received: number }): number {
  return Math.round((item.quantity - item.quantity_received) * 1000) / 1000;
}

/** Quantity field of the receive dialog; a quantity above the open remainder is settled by the over-delivery choice. */
export function ReceiveQuantityInput({
  value,
  onChange,
}: {
  value: number | undefined;
  onChange: (quantity: number) => void;
}) {
  return (
    <Input
      type="number"
      min="0"
      step="0.001"
      className="text-right max-sm:min-h-11"
      placeholder="0"
      value={value || ""}
      onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
    />
  );
}
