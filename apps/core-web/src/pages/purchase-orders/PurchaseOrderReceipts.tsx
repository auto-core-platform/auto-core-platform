import { useTranslation } from "react-i18next";
import { usePurchaseOrderReceipts } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseReceipt } from "@/api/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatQuantity } from "@/lib/format";

function quantitiesLabel(receipt: PurchaseReceipt, po: PurchaseOrder): string {
  return receipt.lines
    .map((line) => {
      const item = po.items.find((candidate) => candidate.id === line.purchase_order_item_id);
      return `${formatQuantity(line.quantity)} × ${item?.catalog_item?.sku ?? line.purchase_order_item_id}`;
    })
    .join(", ");
}

function ReceiptRow({ receipt, po }: { receipt: PurchaseReceipt; po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  return (
    <li className="grid min-w-0 gap-1 break-words py-3 text-sm sm:grid-cols-[7rem_1fr_1fr_10rem] sm:gap-4">
      <span className="font-medium">{formatDate(receipt.received_on)}</span>
      <span>{receipt.delivery_note_number ?? t("purchaseOrders.detail.receipts.noDeliveryNote")}</span>
      <span>
        {quantitiesLabel(receipt, po)}
        {receipt.note ? (
          <span className="block text-muted-foreground">{receipt.note}</span>
        ) : null}
      </span>
      <span className="text-muted-foreground">{receipt.received_by
          ? (receipt.received_by.name ?? t("purchaseOrders.detail.history.unknownActor"))
          : t("purchaseOrders.detail.history.system")}</span>
    </li>
  );
}

/** Goods receipts of the order, oldest first: date, delivery note, quantities, who. */
export function PurchaseOrderReceipts({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  const { data: receipts = [], isLoading, isError } = usePurchaseOrderReceipts(po.id);
  return (
    <Card>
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
                <ReceiptRow key={receipt.id} receipt={receipt} po={po} />
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
