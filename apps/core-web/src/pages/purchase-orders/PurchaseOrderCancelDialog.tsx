import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useCancelPurchaseOrder } from "@/api/purchase-orders";
import type { PurchaseOrder } from "@/api/types";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DisabledReason,
  disabledReasonDescribedBy,
} from "@/components/ui/disabled-reason";
import { InfoHint } from "@/components/ui/info-hint";
import { Label } from "@/components/ui/label";
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label";
import { Textarea } from "@/components/ui/textarea";
import { getErrorMessage } from "@/lib/error-utils";
import { formatQuantity } from "@/lib/format";
import { isBilledNotReceivedError } from "./BilledGoodsComplaint";

/** Quantity already delivered on the order; a non-zero value turns "cancel" into "cancel remainder". */
export function receivedQuantity(po: Pick<PurchaseOrder, "items">): number {
  return po.items.reduce((sum, item) => sum + Number(item.quantity_received), 0);
}

/** What still keeps the order from being cancelled. */
function cancelBlockedReason(reason: string, needsComplaint: boolean) {
  if (reason.trim() === "") return "purchaseOrders.detail.cancel.reasonRequired" as const;
  return needsComplaint ? ("purchaseBills.differences.chooseComplaint" as const) : null;
}

/** Cancels a sent order with a mandatory reason; goods receipts stay (AUT-2575). */
export function PurchaseOrderCancelDialog({
  open,
  onOpenChange,
  po,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  po: PurchaseOrder;
}) {
  const { t } = useTranslation("finance");
  const reasonId = useId();
  const reasonHintId = useId();
  const [reason, setReason] = useState("");
  const cancel = useCancelPurchaseOrder();
  const received = receivedQuantity(po);
  const isRest = po.status === "PARTIAL";
  // AUT-4594: set after the server found billed goods that would no longer come.
  const [billedNotice, setBilledNotice] = useState<string | null>(null);
  const [complaint, setComplaint] = useState(false);
  const missingInput = cancelBlockedReason(reason, billedNotice !== null && !complaint);
  const missingReason = missingInput ? t(missingInput) : null;

  useEffect(() => {
    if (!open) return;
    setReason("");
    setBilledNotice(null);
    setComplaint(false);
  }, [open]);

  const submit = async () => {
    try {
      await cancel.mutateAsync({
        id: po.id,
        reason: reason.trim(),
        ...(complaint ? { complaintForBilledGoods: true } : {}),
      });
      toast.success(t("purchaseOrders.detail.cancel.done"));
      onOpenChange(false);
    } catch (error: unknown) {
      const message = getErrorMessage(error, t("purchaseOrders.detail.cancel.failed"));
      if (isBilledNotReceivedError(error)) setBilledNotice(message);
      else toast.error(message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="po-cancel-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isRest
              ? t("purchaseOrders.detail.cancel.titleRest", {
                  orderNumber: po.order_number,
                })
              : t("purchaseOrders.detail.cancel.title", {
                  orderNumber: po.order_number,
                })}
            <InfoHint label={t("purchaseOrders.detail.cancel.hintLabel")}>
              {t("purchaseOrders.detail.cancel.effect")}
              {received > 0 &&
                ` ${t("purchaseOrders.detail.cancel.hintReceived", { received: formatQuantity(received) })}`}
            </InfoHint>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
            {t("purchaseOrders.detail.cancel.reasonLabel")}
          </Label>
          <Textarea
            id={reasonId}
            aria-required="true"
            maxLength={500}
            rows={3}
            className="max-sm:min-h-11"
            placeholder={t("purchaseOrders.detail.cancel.reasonPlaceholder")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {billedNotice && (
          <div className="space-y-1" data-testid="po-cancel-complaint">
            <p role="alert" className="text-sm text-destructive">{billedNotice}</p>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <Checkbox checked={complaint} onCheckedChange={(checked) => setComplaint(checked === true)} />
              {t("purchaseBills.differences.openComplaint")}
            </label>
          </div>
        )}
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button
            type="button"
            variant="outline"
            className="max-sm:min-h-11"
            onClick={() => onOpenChange(false)}
          >
            {t("purchaseOrders.detail.cancel.back")}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={cancel.isPending}
              label={
                isRest
                  ? t("purchaseOrders.detail.cancel.submitRest")
                  : t("purchaseOrders.detail.cancel.submit")
              }
              className="max-sm:min-h-11"
              disabled={missingReason !== null}
              describedBy={disabledReasonDescribedBy(reasonHintId, missingReason)}
              onClick={submit}
            />
            <DisabledReason id={reasonHintId} reason={missingReason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
