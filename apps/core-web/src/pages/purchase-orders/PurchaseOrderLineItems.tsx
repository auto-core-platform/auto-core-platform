import { hasReplacement, isEmptiedLine } from "@/features/actions/purchase-replacement-predicates";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/error-utils";
import { useDeletePOItem } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import {
  ENTITY_ACTION_IDS,
  executeEntityAction,
  type EntityActionDefinition,
} from "@/features/actions/entity-action";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { BilledGoodsComplaintDialog } from "./BilledGoodsComplaint";
import { PurchaseOrderLineCards } from "./PurchaseOrderLineCards";
import {
  ItemNameCell,
  LineRemoveAction,
  LineSku,
  QuantityCell,
  useCancellableLines,
  useLineLabels,
  useReceiptedItemIds,
  type LineViewProps,
} from "./PurchaseOrderLineParts";
import { OverDeliveryNote } from "./ReceiveOverDelivery";
import { openRemainder } from "./ReceiveQuantityInput";
import { formatQuantity } from "@/lib/format";
import { formatLineTotal, purchaseOrderLineTotal } from "./purchase-order-total";
import { UnitCostCell } from "./PurchaseOrderUnitCostCell";
import type { PurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";

function LineItemRow({ orderId, item, highlighted, popped, editing, editable, onDelete, hasReceipts, cancellation, sentJobLine }: LineViewProps) {
  const { sku, name, isReceived } = useLineLabels(item);

  return (
    <TableRow
      className={`transition-colors duration-500 ${
        highlighted ? "bg-info/10" : ""
      }`}
    >
      <TableCell>
        <LineSku item={item} sku={sku} />
      </TableCell>
      <TableCell>
        <ItemNameCell item={item} name={name} />
        <OverDeliveryNote item={item} />
      </TableCell>
      <TableCell className="text-right">
        <QuantityCell
          item={item}
          popped={popped}
          editing={editing}
          editable={editable && !hasReplacement(item)}
        />
      </TableCell>
      <TableCell className="text-right text-success font-medium">
        {formatQuantity(item.quantity_received)}
      </TableCell>
      <TableCell className="text-right text-warning">
        {formatQuantity(openRemainder(item))}
      </TableCell>
      <TableCell className="text-right">
        <UnitCostCell orderId={orderId} item={item} editable={editable} />
      </TableCell>
      <TableCell className="text-right font-medium" data-testid="po-line-total">
        {formatLineTotal(purchaseOrderLineTotal(item))}
      </TableCell>
      <TableCell className="text-right">
        <LineRemoveAction
          cancellation={cancellation}
          sentJobLine={sentJobLine}
          itemId={item.id}
          label={`${sku} ${name}`}
          disabled={isReceived || !editable || hasReplacement(item)}
          isReceived={isReceived || hasReceipts}
          onDelete={onDelete}
        />
      </TableCell>
    </TableRow>
  );
}

export function LineItemsTable({
  po,
  highlightedRowId,
  poppedQtyRowId,
  editing,
  editable,
}: {
  po: PurchaseOrder;
  highlightedRowId: string | null;
  poppedQtyRowId: string | null;
  editing: PurchaseOrderLineEditing;
  editable: boolean;
}) {
  const { t } = useTranslation("finance");
  const deleteItem = useDeletePOItem();
  const isMobile = useIsMobile();
  const receiptedItemIds = useReceiptedItemIds(po.id);
  const cancellationOf = useCancellableLines(po);

  const deleteLine = (input: { orderId: string; itemId: string; complaintForBilledGoods?: boolean }) => {
    deleteItem.mutate(input, {
      onSuccess: () => {
        toast.success(t("purchaseOrders.detail.toast.itemDeleted"));
      },
      onError: (error) => {
        const retry = () => deleteLine({ ...input, complaintForBilledGoods: true });
        if (editing.complaint.offer(error, retry)) return;
        toast.error(getErrorMessage(error, t("purchaseOrders.detail.toast.deleteItemFailed")));
      },
    });
  };

  const handleDeleteItem = (itemId: string) => {
    const deleteAction: EntityActionDefinition<
      { orderId: string; itemId: string },
      Record<string, never>
    > = {
      id: ENTITY_ACTION_IDS.purchaseOrderDeleteItem,
      kind: "run",
      label: t("purchaseOrders.detail.deleteItem"),
      destructive: true,
      confirm: {
        title: t("purchaseOrders.detail.deleteItem"),
        description: t("purchaseOrders.detail.deleteItemConfirm"),
        confirmLabel: t("actions.delete"),
      },
      isAllowed: () => true,
      isEnabled: () => true,
      run: ({ orderId, itemId: targetItemId }) => {
        deleteLine({ orderId, itemId: targetItemId });
      },
    };
    executeEntityAction(deleteAction, { orderId: po.id, itemId }, {});
  };

  const complaintDialog = <BilledGoodsComplaintDialog complaint={editing.complaint} />;

  if (isMobile) {
    return (
      <>
      <PurchaseOrderLineCards
        po={po}
        highlightedRowId={highlightedRowId}
        poppedQtyRowId={poppedQtyRowId}
        editing={editing}
        editable={editable}
        onDelete={handleDeleteItem}
        receiptedItemIds={receiptedItemIds}
        cancellationOf={cancellationOf}
      />
      {complaintDialog}
      </>
    );
  }

  return (
    <div className="overflow-x-auto rounded-b-xl border-t">
      <Table className="min-w-[640px] [&_td:first-child]:pl-4 [&_th:first-child]:pl-4">
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.sku")}</TableHead>
            <TableHead>{t("columns.item")}</TableHead>
            <TableHead className="text-right">{t("columns.ordered")}</TableHead>
            <TableHead className="text-right">
              {t("columns.received")}
            </TableHead>
            <TableHead className="text-right">
              {t("columns.remaining")}
            </TableHead>
            <TableHead className="text-right">{t("columns.cost")}</TableHead>
            <TableHead className="text-right">{t("columns.total")}</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">
                {t("purchaseOrders.detail.lineActionsHeader")}
              </span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {po.items.filter((item) => !isEmptiedLine(item)).map((item: PurchaseOrderItem) => (
            <LineItemRow
              key={item.id}
              orderId={po.id}
              item={item}
              highlighted={highlightedRowId === item.id}
              popped={poppedQtyRowId === item.id}
              editing={editing}
              editable={editable}
              onDelete={handleDeleteItem}
              hasReceipts={receiptedItemIds.has(item.id)}
              {...cancellationOf(item)}
            />
          ))}
        </TableBody>
      </Table>
      {complaintDialog}
    </div>
  );
}
