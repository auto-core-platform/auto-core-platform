import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccess } from "@/access/use-access";
import { usePurchaseOrderReceipts } from "@/api/purchase-orders";
import type { PurchaseOrder } from "@/api/types";
import { PageCard } from "@/components/page/PageCard";
import { canReceivePurchaseOrder } from "@/features/actions/action-role-predicates";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { useActionParamDispatch } from "@/features/actions/use-action-dialog-param";
import { cn } from "@/lib/utils";
import { PurchaseOrderReceiptRow } from "./PurchaseOrderReceiptRow";
import { RECEIPT_COLUMNS } from "./receipt-labels";
import { CorrectReceiptDialog, ReverseReceiptDialog } from "./ReceiptDialogs";

type OpenDialog = { kind: "reverse" | "correct"; receiptId?: string };

/** The open receipt dialog, from a row button or from Cmd+K (`?action=`). */
function useReceiptDialogs(ready: boolean) {
  const [open, setOpen] = useState<OpenDialog | null>(null);
  const dispatch = useCallback(
    (actionId: string) => {
      const kinds: Record<string, OpenDialog["kind"]> = {
        [ENTITY_ACTION_IDS.purchaseOrderReverseReceipt]: "reverse",
        [ENTITY_ACTION_IDS.purchaseOrderCorrectReceipt]: "correct",
      };
      const kind = kinds[actionId];
      if (!kind || !ready) return false;
      setOpen({ kind });
      return true;
    },
    [ready],
  );
  useActionParamDispatch(dispatch);
  const actions = useMemo(
    () => ({
      onReverse: (receiptId: string) => setOpen({ kind: "reverse", receiptId }),
      onCorrect: (receiptId: string) => setOpen({ kind: "correct", receiptId }),
    }),
    [],
  );
  const close = useCallback(() => setOpen(null), []);
  return { open, actions, close };
}

/** Goods receipts of the order, oldest first: date, delivery note, quantities, who. */
export function PurchaseOrderReceipts({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  const { data: receipts = [], isLoading, isError } = usePurchaseOrderReceipts(po.id);
  const access = useAccess();
  const mayChange = canReceivePurchaseOrder(access);
  const dialogs = useReceiptDialogs(mayChange && !isLoading);
  const actions = mayChange ? dialogs.actions : null;
  const card = "purchaseOrders.detail.receipts";
  return (
    <>
      <PageCard
        title={t(`${card}.title`)}
        testId="purchase-order-receipts-card"
        empty={!isError && receipts.length === 0}
        emptyText={isLoading ? undefined : t(`${card}.empty`)}
      >
        {isError ? (
          <p role="alert" className="text-sm text-destructive">{t(`${card}.loadError`)}</p>
        ) : (
          <div className="@container/receipts">
            <div aria-hidden="true" className={cn("hidden border-b pb-2 text-xs font-medium text-muted-foreground @min-[36rem]/receipts:grid", RECEIPT_COLUMNS)}>
              <span>{t(`${card}.colDate`)}</span>
              <span>{t(`${card}.colDeliveryNote`)}</span>
              <span>{t(`${card}.colQuantities`)} / {t(`${card}.colNote`)}</span>
              <span>{t(`${card}.colBy`)}</span>
            </div>
            <ul className="divide-y" data-testid="purchase-order-receipts">
              {receipts.map((receipt) => (
                <PurchaseOrderReceiptRow key={receipt.id} receipt={receipt} po={po} actions={actions} />
              ))}
            </ul>
          </div>
        )}
      </PageCard>
      {dialogs.open?.kind === "reverse" && (
        <ReverseReceiptDialog
          po={po}
          receipts={receipts}
          receiptId={dialogs.open.receiptId}
          onClose={dialogs.close}
        />
      )}
      {dialogs.open?.kind === "correct" && (
        <CorrectReceiptDialog
          po={po}
          receipts={receipts}
          receiptId={dialogs.open.receiptId}
          onClose={dialogs.close}
        />
      )}
    </>
  );
}
