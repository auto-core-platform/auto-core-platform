import { useTranslation } from "react-i18next";
import type { PurchaseOrderItem } from "@/api/types";
import { FieldError, fieldInvalidProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { orderPriceText, readReceivePrice } from "./receive-prices";
import { lineQuantityName } from "./receive-quantities";

/** Net price of this delivery, prefilled with the order price. */
export function ReceivePriceInput({
  item,
  text,
  onChange,
}: {
  item: PurchaseOrderItem;
  text: string | undefined;
  onChange: (itemId: string, text: string) => void;
}) {
  const { t } = useTranslation("finance");
  const id = `receive-price-error-${item.id}`;
  const error = readReceivePrice(item, text).invalid
    ? t("purchaseOrders.detail.receiveDialog.priceCheck")
    : null;
  return (
    <div className="space-y-1">
      <Input
        type="text"
        inputMode="decimal"
        aria-label={t("purchaseOrders.detail.receiveDialog.priceLabel", {
          item: lineQuantityName(item, t("shared.unknownItem")),
        })}
        className="min-h-11 text-right"
        placeholder="–"
        value={text ?? orderPriceText(item)}
        onChange={(event) => onChange(item.id, event.target.value)}
        {...fieldInvalidProps(id, error)}
      />
      <FieldError id={id} message={error} />
    </div>
  );
}
