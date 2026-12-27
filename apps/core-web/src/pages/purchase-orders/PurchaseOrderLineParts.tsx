import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { usePartCancellations, type PartCancellation } from "@/api/part-cancellations";
import { usePurchaseOrderReceipts } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import { can } from "@/access/access";
import { useAccess } from "@/access/use-access";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CancelLineButton } from "@/features/part-cancellations/CancelLineButton";
import { motionDurationMs } from "@/lib/motion-tokens";
import { LineJobTarget } from "./JobReservationLink";
import { ReplacementNotes } from "./ReplacementNotes";
import { fieldInvalidProps } from "@/components/ui/field-error";
import { formatQuantity } from "@/lib/format";
import { QuantityErrorMessage } from "./QuantityError";
import { lineQuantityName } from "./receive-quantities";
import type { PurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";

export function QuantityCell({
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
  const { t } = useTranslation("finance");
  const errorId = `po-qty-error-${item.id}`;
  const {
    editingItemId,
    editingQty,
    editingQtyError,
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
      transition={{ duration: motionDurationMs.ui / 1000, ease: "easeOut" }}
      className="origin-center"
    >
      {!editable ? (
        <span>{formatQuantity(item.quantity)}</span>
      ) : editingItemId === item.id ? (
        <Input
          ref={editingQtyInputRef}
          type="text"
          inputMode="decimal"
          aria-label={t("purchaseOrders.detail.quantityLabel", {
            item: lineQuantityName(item, t("shared.unknownItem")),
          })}
          {...fieldInvalidProps(errorId, editingQtyError)}
          value={editingQty}
          onChange={(e) => changeEditingQty(e.target.value)}
          onBlur={() => blurEditingQty(item)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitEditingQty(item.id);
            } else if (e.key === "Escape") {
              cancelEditing();
            }
          }}
          className="w-20 text-right"
        />
      ) : (
        <button
          type="button"
          onClick={() => startEditing(item)}
          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-end hover:text-primary"
        >
          {formatQuantity(item.quantity)}
        </button>
      )}
      {editable && editingItemId === item.id ? (
        <QuantityErrorMessage id={errorId} error={editingQtyError} className="mt-1" />
      ) : null}
    </motion.div>
  );
}

export function DeleteItemButton({
  itemId,
  label,
  disabled,
  isReceived,
  onDelete,
}: {
  itemId: string;
  label: string;
  /** No delete for lines that cannot change (completed order). */
  disabled: boolean;
  /** Lines with received goods or a receipt, also a reversed one, keep their record: no delete icon. */
  isReceived: boolean;
  onDelete: (itemId: string) => void;
}) {
  const { t } = useTranslation("finance");
  if (isReceived || disabled) return null;
  return (
    <Button
      size="icon"
      variant="ghost"
      data-action-id={ENTITY_ACTION_IDS.purchaseOrderDeleteItem}
      aria-label={`${t("purchaseOrders.detail.deleteItem")} ${label}`}
      onClick={() => onDelete(itemId)}
      title={t("purchaseOrders.detail.deleteItem")}
    >
      <Trash2 className="h-4 w-4 text-destructive" />
    </Button>
  );
}

/** The end of a line: cancel it with the supplier (sent job line), else delete it. */
export function LineRemoveAction({
  cancellation,
  sentJobLine,
  ...deleteProps
}: React.ComponentProps<typeof DeleteItemButton> & {
  cancellation?: PartCancellation;
  /** Sent for a job: deleting is refused, so no trash icon. */
  sentJobLine: boolean;
}) {
  if (cancellation) return <CancelLineButton entry={cancellation} />;
  if (sentJobLine) return null;
  return <DeleteItemButton {...deleteProps} />;
}

/** SKU of a line: a link to the part for members with stock access, plain text otherwise. */
export function LineSku({ item, sku, className }: { item: PurchaseOrderItem; sku: string; className?: string }) {
  const access = useAccess();
  const classes = `whitespace-nowrap ${className ?? ""}`;
  if (!item.catalog_item_id || !can(access, "catalog.read")) {
    return <span className={classes}>{sku}</span>;
  }
  return (
    <Link
      to={`/inventory/${encodeURIComponent(item.catalog_item_id)}`}
      className={`inline-flex min-h-11 items-center text-primary underline underline-offset-4 hover:no-underline ${classes}`}
      data-testid="po-line-sku-link"
    >
      {sku}
    </Link>
  );
}

export function ItemNameCell({ item, name }: { item: PurchaseOrderItem; name: string }) {
  return (
    <>
      {name}
      <LineJobTarget item={item} />
      <ReplacementNotes item={item} />
    </>
  );
}

export interface LineViewProps {
  orderId: string;
  item: PurchaseOrderItem;
  highlighted: boolean;
  popped: boolean;
  editing: PurchaseOrderLineEditing;
  editable: boolean;
  onDelete: (itemId: string) => void;
  /** A goods receipt names this line, also a reversed one. */
  hasReceipts: boolean;
  /** The open cancellation entry of a line sent for a job. */
  cancellation?: PartCancellation;
  sentJobLine: boolean;
}

/** Open lines of a sent order that a job waits for, each with its cancellation entry (AUT-3293). */
export function useCancellableLines(po: PurchaseOrder) {
  const access = useAccess();
  const sent = po.status !== "DRAFT";
  const { data = [] } = usePartCancellations(po.id, sent && can(access, "parts.requisition.purchase"));
  const open = new Map(data.filter((entry) => entry.state === "OPEN").map((entry) => [entry.purchaseOrderItemId, entry]));
  return (item: PurchaseOrderItem) => {
    const sentJobLine = sent && Boolean(item.job_reservation);
    return { sentJobLine, cancellation: sentJobLine ? open.get(item.id) : undefined };
  };
}

export function useReceiptedItemIds(orderId: string): ReadonlySet<string> {
  const { data: receipts = [] } = usePurchaseOrderReceipts(orderId);
  return new Set(receipts.flatMap((receipt) => receipt.lines.map((line) => line.purchase_order_item_id)));
}

/** SKU, name and received flag of a line, shared by the table row and the phone card. */
export function useLineLabels(item: PurchaseOrderItem) {
  const { t } = useTranslation("finance");
  return {
    sku: item.catalog_item?.sku || t("shared.notAvailable"),
    name: item.catalog_item?.name || t("shared.unknownItem"),
    isReceived: item.quantity_received > 0,
  };
}
