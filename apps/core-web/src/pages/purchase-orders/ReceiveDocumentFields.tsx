import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayInputValue } from "@/lib/date-utils";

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
  onChange,
}: {
  values: ReceiveDocumentValues;
  onChange: (values: ReceiveDocumentValues) => void;
}) {
  const { t } = useTranslation("finance");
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
        <Input
          id="receive-received-on"
          type="date"
          max={todayInputValue()}
          className="max-sm:min-h-11"
          value={values.receivedOn}
          onChange={(e) => onChange({ ...values, receivedOn: e.target.value })}
        />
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
