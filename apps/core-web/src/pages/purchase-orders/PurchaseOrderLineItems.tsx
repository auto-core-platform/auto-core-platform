import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/error-utils";
import { Trash2 } from "lucide-react";
import { useDeletePOItem } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import {
  ENTITY_ACTION_IDS,
  executeEntityAction,
  type EntityActionDefinition,
} from "@/features/actions/entity-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency } from "@/lib/utils";
import { JobReservationLink } from "./JobReservationLink";
import { OverDeliveryNote } from "./ReceiveOverDelivery";
import { purchaseOrderLineTotal } from "./purchase-order-total";
import { UnitCostCell } from "./PurchaseOrderUnitCostCell";
import type { PurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";

function QuantityCell({
  item,
  popped,
  editing,
  editable,
}: {
  item: PurchaseOrderItem;
  popped: boolean;
  editing: PurchaseOrderLineEditing;
  editable: boolean;
}) {
  const {
    editingItemId,
    editingQty,
    editingQtyInputRef,
    startEditing,
    cancelEditing,
    changeEditingQty,
    commitEditingQty,
    blurEditingQty,
  } = editing;

  return (
    <motion.div
      animate={popped ? { scale: [1, 1.2, 1] } : { scale: 1 }}
      transition={{ duration: 0.24, ease: "easeOut" }}
      className="origin-center"
    >
      {!editable ? (
        <span>{item.quantity}</span>
      ) : editingItemId === item.id ? (
        <Input
          ref={editingQtyInputRef}
          type="number"
          min="1"
          value={editingQty}
          onChange={(e) => changeEditingQty(item, e.target.value)}
          onBlur={() => blurEditingQty(item)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitEditingQty(item.id);
            } else if (e.key === "Escape") {
              cancelEditing();
            }
          }}
          className="w-16 text-right"
        />
      ) : (
        <button
          type="button"
          onClick={() => startEditing(item)}
          className="cursor-pointer hover:text-primary"
        >
          {item.quantity}
        </button>
      )}
    </motion.div>
  );
}

function DeleteItemButton({
  itemId,
  label,
  disabled,
  isReceived,
  onDelete,
}: {
  itemId: string;
  label: string;
  disabled: boolean;
  isReceived: boolean;
  onDelete: (itemId: string) => void;
}) {
  const { t } = useTranslation("finance");
  return (
    <Button
      size="icon"
      variant="ghost"
      data-action-id={ENTITY_ACTION_IDS.purchaseOrderDeleteItem}
      aria-label={`${t("purchaseOrders.detail.deleteItem")} ${label}`}
      onClick={() => onDelete(itemId)}
      disabled={disabled}
      title={
        isReceived
          ? t("purchaseOrders.detail.cannotDeleteReceived")
          : t("purchaseOrders.detail.deleteItem")
      }
    >
      <Trash2 className="h-4 w-4 text-destructive" />
    </Button>
  );
}

function ItemNameCell({ item, name }: { item: PurchaseOrderItem; name: string }) {
  return (
    <>
      {name}
      {item.job_reservation ? <JobReservationLink job={item.job_reservation} /> : null}
    </>
  );
}

function LineItemRow({
  orderId,
  item,
  highlighted,
  popped,
  editing,
  editable,
  onDelete,
}: {
  orderId: string;
  item: PurchaseOrderItem;
  highlighted: boolean;
  popped: boolean;
  editing: PurchaseOrderLineEditing;
  editable: boolean;
  onDelete: (itemId: string) => void;
}) {
  const { t } = useTranslation("finance");
  const sku = item.catalog_item?.sku || t("shared.notAvailable");
  const name = item.catalog_item?.name || t("shared.unknownItem");
  const isReceived = item.quantity_received > 0;

  return (
    <TableRow
      className={`transition-colors duration-500 ${
        highlighted ? "bg-info/10" : ""
      }`}
    >
      <TableCell>{sku}</TableCell>
      <TableCell>
        <ItemNameCell item={item} name={name} />
        <OverDeliveryNote item={item} />
      </TableCell>
      <TableCell className="text-right">
        <QuantityCell
          item={item}
          popped={popped}
          editing={editing}
          editable={editable}
        />
      </TableCell>
      <TableCell className="text-right text-success font-medium">
        {item.quantity_received}
      </TableCell>
      <TableCell className="text-right text-warning">
        {item.quantity - item.quantity_received}
      </TableCell>
      <TableCell className="text-right">
        <UnitCostCell orderId={orderId} item={item} editable={editable} />
      </TableCell>
      <TableCell className="text-right font-medium" data-testid="po-line-total">
        {formatCurrency(purchaseOrderLineTotal(item))}
      </TableCell>
      <TableCell className="text-right">
        <DeleteItemButton
          itemId={item.id}
          label={`${sku} ${name}`}
          disabled={isReceived || !editable}
          isReceived={isReceived}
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
        deleteItem.mutate(
          {
            orderId,
            itemId: targetItemId,
          },
          {
            onSuccess: () => {
              toast.success(t("purchaseOrders.detail.toast.itemDeleted"));
            },
            onError: (error) => {
              toast.error(
                getErrorMessage(
                  error,
                  t("purchaseOrders.detail.toast.deleteItemFailed"),
                ),
              );
            },
          },
        );
      },
    };
    executeEntityAction(deleteAction, { orderId: po.id, itemId }, {});
  };

  return (
    <div className="border rounded-md overflow-x-auto">
      <Table className="min-w-[640px]">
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
          {po.items.map((item: PurchaseOrderItem) => (
            <LineItemRow
              key={item.id}
              orderId={po.id}
              item={item}
              highlighted={highlightedRowId === item.id}
              popped={poppedQtyRowId === item.id}
              editing={editing}
              editable={editable}
              onDelete={handleDeleteItem}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
