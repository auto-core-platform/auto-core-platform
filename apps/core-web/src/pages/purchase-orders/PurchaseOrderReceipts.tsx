import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccess } from "@/access/use-access";
import { usePurchaseOrderReceipts } from "@/api/purchase-orders";
import type { PurchaseOrder } from "@/api/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { canReceivePurchaseOrder } from "@/features/actions/action-role-predicates";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { useActionParamDispatch } from "@/features/actions/use-action-dialog-param";
import { PurchaseOrderReceiptRow } from "./PurchaseOrderReceiptRow";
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
  return (
    <Card data-testid="purchase-order-receipts-card">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t("purchaseOrders.detail.receipts.title")}</CardTitle>
      </CardHeader>
      <CardContent className="p-3">
        {isError ? (
          <p role="alert" className="text-sm text-destructive">{t("purchaseOrders.detail.receipts.loadError")}</p>
        ) : receipts.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">{t("purchaseOrders.detail.receipts.empty")}</p>
        ) : (
          <>
            <div
              aria-hidden="true"
              className="hidden gap-4 border-b pb-2 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[7rem_1fr_1fr_10rem]"
            >
              <span>{t("purchaseOrders.detail.receipts.colDate")}</span>
              <span>{t("purchaseOrders.detail.receipts.colDeliveryNote")}</span>
              <span>{t("purchaseOrders.detail.receipts.colQuantities")} / {t("purchaseOrders.detail.receipts.colNote")}</span>
              <span>{t("purchaseOrders.detail.receipts.colBy")}</span>
            </div>
            <ul className="divide-y" data-testid="purchase-order-receipts">
              {receipts.map((receipt) => (
                <PurchaseOrderReceiptRow key={receipt.id} receipt={receipt} po={po} actions={actions} />
              ))}
            </ul>
          </>
        )}
      </CardContent>
      {dialogs.open?.kind === "reverse" && (
        <ReverseReceiptDialog
          po={po}
          receipts={receipts.filter((receipt) => receipt.reversal_block === null)}
          receiptId={dialogs.open.receiptId}
          onClose={dialogs.close}
        />
      )}
      {dialogs.open?.kind === "correct" && (
        <CorrectReceiptDialog
          po={po}
          receipts={receipts.filter((receipt) => !receipt.reversed)}
          receiptId={dialogs.open.receiptId}
          onClose={dialogs.close}
        />
      )}
    </Card>
  );
}
