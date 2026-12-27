import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DateField } from "@/components/ui/date-field"
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayInputValue } from "@/lib/date-utils";
import { formatIsoDateOnly } from "@/lib/format";
import { viennaToday } from "@/lib/remaining-days";

export interface ReceiveDocumentValues {
  deliveryNoteNumber: string;
  receivedOn: string;
  note: string;
}

/** Document state of one goods receipt; `payload` leaves out empty optional texts. */
export function useReceiveDocument() {
  const [values, setValues] = useState<ReceiveDocumentValues>(() => ({
    deliveryNoteNumber: "",
    receivedOn: todayInputValue(),
    note: "",
  }));
  const payload = {
    ...(values.deliveryNoteNumber.trim()
      ? { deliveryNoteNumber: values.deliveryNoteNumber.trim() }
      : {}),
    ...(values.receivedOn ? { receivedOn: values.receivedOn } : {}),
    ...(values.note.trim() ? { note: values.note.trim() } : {}),
  };
  const reset = () =>
    setValues({ deliveryNoteNumber: "", receivedOn: todayInputValue(), note: "" });
  return { values, setValues, payload, reset };
}

export function ReceiveDocumentFields({
  values,
  orderedAt,
  onChange,
}: {
  values: ReceiveDocumentValues;
  /** Creation time of the order: an earlier delivery date gets a hint (AUT-3305). */
  orderedAt: string;
  onChange: (values: ReceiveDocumentValues) => void;
}) {
  const { t } = useTranslation("finance");
  const orderDay = viennaToday(new Date(orderedAt));
  const isBeforeOrder = values.receivedOn !== "" && values.receivedOn < orderDay;
  return (
    <div className="grid gap-4 pt-4 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="receive-delivery-note">
          {t("purchaseOrders.detail.receiveDialog.deliveryNoteNumber")}
        </Label>
        <Input
          id="receive-delivery-note"
          maxLength={100}
          className="max-sm:min-h-11"
          value={values.deliveryNoteNumber}
          onChange={(e) => onChange({ ...values, deliveryNoteNumber: e.target.value })}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="receive-received-on">
          {t("purchaseOrders.detail.receiveDialog.receivedOn")}
        </Label>
        <DateField
          id="receive-received-on"
          maxDate={todayInputValue()}
          value={values.receivedOn}
          aria-describedby={isBeforeOrder ? "receive-received-on-hint" : undefined}
          onChange={(receivedOn) => onChange({ ...values, receivedOn })}
        />
        {isBeforeOrder ? (
          <p id="receive-received-on-hint" role="status" className="text-sm font-medium text-warning">
            {t("purchaseOrders.detail.receiveDialog.beforeOrderDate", {
              date: formatIsoDateOnly(orderDay),
            })}
          </p>
        ) : null}
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="receive-note">{t("purchaseOrders.detail.receiveDialog.note")}</Label>
        <Input
          id="receive-note"
          maxLength={500}
          className="max-sm:min-h-11"
          placeholder={t("purchaseOrders.detail.receiveDialog.notePlaceholder")}
          value={values.note}
          onChange={(e) => onChange({ ...values, note: e.target.value })}
        />
      </div>
    </div>
  );
}
