import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  fetchPurchaseOrderPdf,
  useSendPurchaseOrder,
  useSupplierInformedByPhone,
} from "@/api/purchase-orders";
import { useOrderFiles } from "@/api/order-files";
import type { PurchaseOrder } from "@/api/types";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DeliveryAddressNotice } from "./DeliveryAddressNotice";
import { useSupplierNote } from "./use-supplier-note";
import { MissingCostNotice } from "./MissingCostNotice";
import { getErrorMessage } from "@/lib/error-utils";
import { triggerBlobDownload } from "@/lib/download";

type Language = "de" | "en";

/** AUT-3294: a draft goes out for the first time; a sent order again, as change or cancellation when pending. */
function titleKey(po: PurchaseOrder) {
  if (po.status === "DRAFT") return "purchaseOrders.detail.send.title" as const;
  if (!po.supplier_change_pending) return "purchaseOrders.detail.send.titleResend" as const;
  return po.status === "CANCELLED"
    ? ("purchaseOrders.detail.send.titleCancellation" as const)
    : ("purchaseOrders.detail.send.titleChange" as const);
}

function SupplierNoteField({ note }: { note: ReturnType<typeof useSupplierNote> }) {
  const { t } = useTranslation("finance");
  return (
    <div className="space-y-2">
      <Label htmlFor="po-send-note">{t("purchaseOrders.detail.send.note")}</Label>
      <Textarea
        id="po-send-note"
        maxLength={500}
        rows={3}
        value={note.value}
        onChange={(event) => note.setValue(event.target.value)}
      />
    </div>
  );
}

/** The dialog's three requests; each one first lets the page save an open quantity. */
function usePurchaseOrderSendActions({
  po,
  recipient,
  note,
  beforeSend,
  onMarkOnly,
  onDone,
}: {
  po: PurchaseOrder;
  recipient: string;
  note: ReturnType<typeof useSupplierNote>;
  beforeSend: () => Promise<boolean> | undefined;
  onMarkOnly: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation("finance");
  const language: Language = i18n.language?.startsWith("en") ? "en" : "de";
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const send = useSendPurchaseOrder();
  const phone = useSupplierInformedByPhone();
  const isResend = po.status !== "DRAFT";

  const preview = async () => {
    setIsPreviewing(true);
    try {
      if ((await beforeSend()) === false) return;
      await note.save();
      const blob = await fetchPurchaseOrderPdf(po.id, language);
      triggerBlobDownload(blob, `${po.order_number}.pdf`);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("purchaseOrders.detail.send.previewFailed")));
    } finally {
      setIsPreviewing(false);
    }
  };

  const submit = async (event: MouseEvent) => {
    // The second click of a double click: a fast failure has already re-enabled the button.
    if (event.detail > 1) return;
    const email = recipient.trim();
    setIsSubmitting(true);
    try {
      if ((await beforeSend()) === false) return;
      await note.save();
      await send.mutateAsync({
        id: po.id,
        recipientEmail: email,
        language,
        ...(isResend ? { resend: true } : {}),
      });
      toast.success(
        isResend
          ? t("purchaseOrders.detail.send.resent", { email })
          : t("purchaseOrders.detail.send.sent", { email }),
      );
      onDone();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("purchaseOrders.detail.send.sendFailed")));
    } finally {
      setIsSubmitting(false);
    }
  };

  const informByPhone = async () => {
    try {
      if ((await beforeSend()) === false) return;
      await phone.mutateAsync(po.id);
      toast.success(t("purchaseOrders.detail.send.informed"));
      onDone();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("purchaseOrders.detail.send.sendFailed")));
    }
  };

  const markOnly = () => {
    onDone();
    onMarkOnly();
  };

  // Only an edited remark makes "mark as sent" wait for a request.
  const saveNoteAndMarkOnly = async () => {
    setIsSubmitting(true);
    try {
      await note.save();
      markOnly();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("purchaseOrders.detail.send.sendFailed")));
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    preview,
    submit,
    informByPhone,
    markOnly: () => (note.isDirty ? void saveNoteAndMarkOnly() : markOnly()),
    isPreviewing,
    isSubmitting,
    isSending: send.isPending,
    isInforming: phone.isPending,
  };
}

export function PurchaseOrderSendDialog({
  open,
  onOpenChange,
  po,
  beforeSend,
  onMarkOnly,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  po: PurchaseOrder;
  /** Resolves `false` when the order must not go out, e.g. a quantity was not saved. */
  beforeSend: () => Promise<boolean> | undefined;
  onMarkOnly: () => void;
}) {
  const { t } = useTranslation("finance");
  const note = useSupplierNote(po, open);
  const [recipient, setRecipient] = useState(po.vendor?.email ?? "");
  const isResend = po.status !== "DRAFT";
  // AUT-4579: an order confirmed file by file cannot go out as one e-mail; only the phone note remains.
  const perFile = useOrderFiles(po.id).data?.perFile === true;

  useEffect(() => {
    if (open) setRecipient(po.vendor?.email ?? "");
  }, [open, po.vendor?.email]);

  const { preview, submit, informByPhone, markOnly, isPreviewing, isSubmitting, isSending, isInforming } =
    usePurchaseOrderSendActions({ po, recipient, note, beforeSend, onMarkOnly, onDone: () => onOpenChange(false) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(titleKey(po), { orderNumber: po.order_number })}</DialogTitle>
        </DialogHeader>
        {!perFile && (
          <>
            <div className="space-y-2">
              <Label htmlFor="po-send-recipient">{t("purchaseOrders.detail.send.recipient")}</Label>
              <Input
                id="po-send-recipient"
                type="email"
                inputMode="email"
                autoComplete="off"
                className="max-sm:min-h-11"
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
              />
            </div>
            {!isResend && <SupplierNoteField note={note} />}
            <DeliveryAddressNotice site={po.site} />
            <MissingCostNotice items={po.items} context="send" />
          </>
        )}
        <DialogFooter className="gap-2 max-sm:flex-col">
          {!perFile && (
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={preview} disabled={isPreviewing}>
              {t("purchaseOrders.detail.send.preview")}
            </Button>
          )}
          {!isResend && (
            <Button
              type="button"
              variant="outline"
              className="max-sm:min-h-11"
              disabled={isSubmitting}
              onClick={markOnly}
            >
              {t("purchaseOrders.detail.send.markOnly")}
            </Button>
          )}
          {isResend && po.supplier_change_pending && (
            <Button
              type="button"
              variant="outline"
              className="max-sm:min-h-11"
              disabled={isSubmitting || isInforming}
              onClick={informByPhone}
            >
              {t("purchaseOrders.detail.send.byPhone")}
            </Button>
          )}
          {!perFile && (
            <SubmitButtonPending
              pending={isSubmitting || isSending}
              label={t("purchaseOrders.detail.send.submit")}
              className="max-sm:min-h-11"
              disabled={recipient.trim() === ""}
              onClick={submit}
            />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
