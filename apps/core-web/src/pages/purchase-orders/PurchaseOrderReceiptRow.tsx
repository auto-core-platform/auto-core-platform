import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { PurchaseOrder, PurchaseReceipt } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { RECEIPT_COLUMNS, receiptQuantitiesLabel } from "./receipt-labels";

export type ReceiptRowActions = {
  onReverse: (receiptId: string) => void;
  onCorrect: (receiptId: string) => void;
};

function useBlockReason(receipt: PurchaseReceipt): string | null {
  const { t } = useTranslation("finance");
  const block = receipt.reversal_block;
  if (!block || block === "PURCHASE_RECEIPT_ALREADY_REVERSED") return null;
  return t(`purchaseOrders.detail.receipts.block.${block}`);
}

function RowButtons({ receipt, onReverse, onCorrect }: { receipt: PurchaseReceipt } & ReceiptRowActions) {
  const { t } = useTranslation("finance");
  const reasonId = useId();
  const blocked = useBlockReason(receipt);
  return (
    <div className="flex flex-col gap-1 @min-[36rem]/receipts:col-span-4 @min-[36rem]/receipts:items-end">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="max-sm:min-h-11 max-sm:flex-1"
          data-action-id={ENTITY_ACTION_IDS.purchaseOrderCorrectReceipt}
          onClick={() => onCorrect(receipt.id)}
        >
          {t("purchaseOrders.detail.receipts.correct")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-sm:min-h-11 max-sm:flex-1"
          data-action-id={ENTITY_ACTION_IDS.purchaseOrderReverseReceipt}
          disabled={blocked !== null}
          aria-describedby={disabledReasonDescribedBy(reasonId, blocked)}
          onClick={() => onReverse(receipt.id)}
        >
          {t("purchaseOrders.detail.receipts.reverse")}
        </Button>
      </div>
      <DisabledReason id={reasonId} reason={blocked} />
    </div>
  );
}

function ReversedNote({ reversed }: { reversed: NonNullable<PurchaseReceipt["reversed"]> }) {
  const { t } = useTranslation("finance");
  return (
    <div className="flex flex-wrap items-center gap-2 @min-[36rem]/receipts:col-span-4">
      <Badge variant="outline">{t("purchaseOrders.detail.receipts.reversedBadge")}</Badge>
      <span className="text-muted-foreground">
        {t("purchaseOrders.detail.receipts.reversedBy", {
          name: reversed.by?.name ?? t("purchaseOrders.detail.history.unknownActor"),
          reason: reversed.reason ?? "",
        })}
      </span>
    </div>
  );
}

/** One receipt: date, delivery note, quantities, who; with its actions when the member may receive goods. */
export function PurchaseOrderReceiptRow({
  receipt,
  po,
  actions,
}: {
  receipt: PurchaseReceipt;
  po: PurchaseOrder;
  actions: ReceiptRowActions | null;
}) {
  const { t } = useTranslation("finance");
  const reversed = receipt.reversed;
  const actor = receipt.received_by
    ? (receipt.received_by.name ?? t("purchaseOrders.detail.history.unknownActor"))
    : t("purchaseOrders.detail.history.system");
  return (
    <li className={cn("grid min-w-0 gap-1 break-words py-3 text-sm first:pt-1 last:pb-0", RECEIPT_COLUMNS)}>
      <span className="font-medium">{formatDate(receipt.received_on)}</span>
      <span>
        {receipt.delivery_note_number ? (
          <>
            <span className="text-muted-foreground @min-[36rem]/receipts:hidden">{t("purchaseOrders.detail.receipts.colDeliveryNote")} </span>
            <span>{receipt.delivery_note_number}</span>
          </>
        ) : (
          t("purchaseOrders.detail.receipts.noDeliveryNote")
        )}
      </span>
      <span>
        <span className={cn(reversed && "line-through")}>{receiptQuantitiesLabel(receipt, po)}</span>
        {receipt.note ? (
          <span className="block text-muted-foreground">{receipt.note}</span>
        ) : null}
      </span>
      <span className="text-muted-foreground">{actor}</span>
      {reversed ? (
        <ReversedNote reversed={reversed} />
      ) : (
        actions && <RowButtons receipt={receipt} {...actions} />
      )}
    </li>
  );
}
