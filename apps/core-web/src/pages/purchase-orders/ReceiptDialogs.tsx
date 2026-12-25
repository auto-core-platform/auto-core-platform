import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useCorrectReceipt, useReverseReceipt } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseReceipt } from "@/api/types";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { guardDateSave } from "@/components/ui/date-guard";
import { todayInputValue } from "@/lib/date-utils";
import { getErrorMessage } from "@/lib/error-utils";
import { formatDate } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { receiptQuantitiesLabel } from "./receipt-labels";

export type ReceiptDialogProps = {
  po: PurchaseOrder;
  /** All receipts of the order; the dialog offers those it may act on. */
  receipts: PurchaseReceipt[];
  /** Preselected receipt (row button); from Cmd+K the member picks one. */
  receiptId?: string;
  onClose: () => void;
};

/**
 * The chosen receipt stays in the dialog when it stops being eligible (refused, or changed by a
 * colleague): the dialog never moves to another receipt on its own.
 */
function useSelectedReceipt(
  receipts: PurchaseReceipt[],
  eligible: (receipt: PurchaseReceipt) => boolean,
  receiptId: string | undefined,
) {
  const [selected, setSelected] = useState(receiptId);
  const options = receipts.filter((candidate) => eligible(candidate) || candidate.id === selected);
  // Nothing chosen yet and only one possible: that one is the choice from now on.
  if (selected === undefined && options.length === 1) setSelected(options[0].id);
  const receipt = options.find((candidate) => candidate.id === selected);
  return { receipt, options, setSelected };
}

const isReversible = (receipt: PurchaseReceipt) => receipt.reversal_block === null;
const isCorrectable = (receipt: PurchaseReceipt) => !receipt.reversed;

function ReceiptSelect({
  po,
  receipts,
  value,
  onChange,
}: {
  po: PurchaseOrder;
  receipts: PurchaseReceipt[];
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation("finance");
  const id = useId();
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {t("purchaseOrders.detail.receipts.receipt")}
      </Label>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger id={id} aria-required="true" className="w-full max-sm:min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {receipts.map((receipt) => (
            <SelectItem key={receipt.id} value={receipt.id}>
              {[
                formatDate(receipt.received_on),
                receipt.delivery_note_number,
                receiptQuantitiesLabel(receipt, po),
              ]
                .filter(Boolean)
                .join(" · ")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ReceiptDialogShell({
  title,
  onClose,
  children,
  testId,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  testId: string;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid={testId}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function ReceiptDialogFooter({
  onClose,
  label,
  pending,
  disabledReason,
  onSubmit,
}: {
  onClose: () => void;
  label: string;
  pending: boolean;
  disabledReason: string | null;
  onSubmit: () => void;
}) {
  const { t } = useTranslation("finance");
  const reasonId = useId();
  return (
    <DialogFooter className="mt-4 gap-2 max-sm:flex-col">
      <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
        {t("purchaseOrders.detail.receipts.back")}
      </Button>
      <div className="flex flex-col gap-1 sm:items-end">
        <SubmitButtonPending
          pending={pending}
          label={label}
          className="max-sm:min-h-11"
          disabled={disabledReason !== null}
          describedBy={disabledReasonDescribedBy(reasonId, disabledReason)}
          onClick={onSubmit}
        />
        <DisabledReason id={reasonId} reason={disabledReason} />
      </div>
    </DialogFooter>
  );
}

/** Takes a whole receipt back, with a mandatory reason (AUT-3287). */
export function ReverseReceiptDialog({ po, receipts, receiptId, onClose }: ReceiptDialogProps) {
  const { t } = useTranslation("finance");
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const { receipt, options, setSelected } = useSelectedReceipt(receipts, isReversible, receiptId);
  const reverse = useReverseReceipt();
  const missing = !receipt
    ? t("purchaseOrders.detail.receipts.receiptRequired")
    : receipt.reversal_block
      ? t(`purchaseOrders.detail.receipts.block.${receipt.reversal_block}`)
      : reason.trim() === ""
        ? t("purchaseOrders.detail.receipts.reasonRequired")
        : null;

  const submit = async () => {
    if (!receipt) return;
    try {
      await reverse.mutateAsync({ orderId: po.id, receiptId: receipt.id, reason: reason.trim() });
      toast.success(t("purchaseOrders.detail.receipts.reversedDone"));
      onClose();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, i18n.t("common:apiErrors.purchaseOrders.reverseReceiptFailed")));
    }
  };

  return (
    <ReceiptDialogShell
      testId="po-reverse-receipt-dialog"
      onClose={onClose}
      title={
        <>
          {t("purchaseOrders.detail.receipts.reverseTitle")}
          <InfoHint label={t("purchaseOrders.detail.receipts.hintLabel")}>
            {t("purchaseOrders.detail.receipts.effect")}
          </InfoHint>
        </>
      }
    >
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("purchaseOrders.detail.receipts.none")}</p>
      ) : (
        <div className="space-y-4">
          <ReceiptSelect po={po} receipts={options} value={receipt?.id} onChange={setSelected} />
          <div className="grid gap-2">
            <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
              {t("purchaseOrders.detail.receipts.reasonLabel")}
            </Label>
            <Textarea
              id={reasonId}
              aria-required="true"
              maxLength={500}
              rows={3}
              className="max-sm:min-h-11"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        </div>
      )}
      <ReceiptDialogFooter
        onClose={onClose}
        label={t("purchaseOrders.detail.receipts.reverse")}
        pending={reverse.isPending}
        disabledReason={missing}
        onSubmit={submit}
      />
    </ReceiptDialogShell>
  );
}

type CorrectionValues = { deliveryNoteNumber: string; receivedOn: string; note: string };

const valuesOf = (receipt: PurchaseReceipt): CorrectionValues => ({
  deliveryNoteNumber: receipt.delivery_note_number ?? "",
  receivedOn: receipt.received_on,
  note: receipt.note ?? "",
});

/** Only the fields the member changed are sent. */
function changedFields(receipt: PurchaseReceipt, values: CorrectionValues): Partial<CorrectionValues> {
  const before = valuesOf(receipt);
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => before[key as keyof CorrectionValues] !== value),
  );
}

function CorrectionForm({
  po,
  receipt,
  onClose,
}: {
  po: PurchaseOrder;
  receipt: PurchaseReceipt;
  onClose: () => void;
}) {
  const { t } = useTranslation("finance");
  const id = useId();
  const [values, setValues] = useState(() => valuesOf(receipt));
  const correct = useCorrectReceipt();
  const changes = changedFields(receipt, values);
  const disabledReason = receipt.reversed
    ? t("purchaseOrders.detail.receipts.block.PURCHASE_RECEIPT_ALREADY_REVERSED")
    : !values.receivedOn
      ? t("purchaseOrders.detail.receipts.dateRequired")
      : Object.keys(changes).length === 0
        ? t("purchaseOrders.detail.receipts.noChange")
        : null;

  const submit = async () => {
    try {
      await correct.mutateAsync({ orderId: po.id, receiptId: receipt.id, changes });
      toast.success(t("purchaseOrders.detail.receipts.correctedDone"));
      onClose();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, i18n.t("common:apiErrors.purchaseOrders.correctReceiptFailed")));
    }
  };

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-number`}>
            {t("purchaseOrders.detail.receiveDialog.deliveryNoteNumber")}
          </Label>
          <Input
            id={`${id}-number`}
            maxLength={100}
            className="max-sm:min-h-11"
            value={values.deliveryNoteNumber}
            onChange={(e) => setValues({ ...values, deliveryNoteNumber: e.target.value })}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-date`} className={REQUIRED_LABEL_CLASS}>
            {t("purchaseOrders.detail.receiveDialog.receivedOn")}
          </Label>
          <DateField
            id={`${id}-date`}
            required
            maxDate={todayInputValue()}
            value={values.receivedOn}
            onChange={(receivedOn) => setValues({ ...values, receivedOn })}
          />
        </div>
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor={`${id}-note`}>{t("purchaseOrders.detail.receiveDialog.note")}</Label>
          <Input
            id={`${id}-note`}
            maxLength={500}
            className="max-sm:min-h-11"
            value={values.note}
            onChange={(e) => setValues({ ...values, note: e.target.value })}
          />
        </div>
      </div>
      <ReceiptDialogFooter
        onClose={onClose}
        label={t("purchaseOrders.detail.receipts.save")}
        pending={correct.isPending}
        disabledReason={disabledReason}
        onSubmit={guardDateSave(submit)}
      />
    </>
  );
}

/** Corrects delivery note number, date and note without touching stock (AUT-3287). */
export function CorrectReceiptDialog({ po, receipts, receiptId, onClose }: ReceiptDialogProps) {
  const { t } = useTranslation("finance");
  const { receipt, options, setSelected } = useSelectedReceipt(receipts, isCorrectable, receiptId);
  return (
    <ReceiptDialogShell
      testId="po-correct-receipt-dialog"
      onClose={onClose}
      title={t("purchaseOrders.detail.receipts.correctTitle")}
    >
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("purchaseOrders.detail.receipts.none")}</p>
      ) : (
        options.length > 1 && (
          <ReceiptSelect po={po} receipts={options} value={receipt?.id} onChange={setSelected} />
        )
      )}
      {receipt && <CorrectionForm key={receipt.id} po={po} receipt={receipt} onClose={onClose} />}
    </ReceiptDialogShell>
  );
}
