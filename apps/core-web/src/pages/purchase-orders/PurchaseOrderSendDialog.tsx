import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { fetchPurchaseOrderPdf, useSendPurchaseOrder } from "@/api/purchase-orders";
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
import { MissingCostNotice } from "./MissingCostNotice";
import { getErrorMessage } from "@/lib/error-utils";
import { triggerBlobDownload } from "@/lib/download";

type Language = "de" | "en";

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
  const { t, i18n } = useTranslation("finance");
  const language: Language = i18n.language?.startsWith("en") ? "en" : "de";
  const [recipient, setRecipient] = useState(po.vendor?.email ?? "");
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const send = useSendPurchaseOrder();

  useEffect(() => {
    if (open) setRecipient(po.vendor?.email ?? "");
  }, [open, po.vendor?.email]);

  const preview = async () => {
    setIsPreviewing(true);
    try {
      if ((await beforeSend()) === false) return;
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
      await send.mutateAsync({ id: po.id, recipientEmail: email, language });
      toast.success(t("purchaseOrders.detail.send.sent", { email }));
      onOpenChange(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("purchaseOrders.detail.send.sendFailed")));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("purchaseOrders.detail.send.title", { orderNumber: po.order_number })}</DialogTitle>
        </DialogHeader>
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
        <MissingCostNotice items={po.items} context="send" />
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={preview} disabled={isPreviewing}>
            {t("purchaseOrders.detail.send.preview")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="max-sm:min-h-11"
            disabled={isSubmitting}
            onClick={() => {
              onOpenChange(false);
              onMarkOnly();
            }}
          >
            {t("purchaseOrders.detail.send.markOnly")}
          </Button>
          <SubmitButtonPending
            pending={isSubmitting || send.isPending}
            label={t("purchaseOrders.detail.send.submit")}
            className="max-sm:min-h-11"
            disabled={recipient.trim() === ""}
            onClick={submit}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
