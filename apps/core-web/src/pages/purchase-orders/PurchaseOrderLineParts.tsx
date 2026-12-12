import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { Trash2 } from "lucide-react";
import type { PurchaseOrderItem } from "@/api/types";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { motionDurationMs } from "@/lib/motion-tokens";
import { JobReservationLink } from "./JobReservationLink";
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
      transition={{ duration: motionDurationMs.ui / 1000, ease: "easeOut" }}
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
          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-end hover:text-primary"
        >
          {item.quantity}
        </button>
      )}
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

export function ItemNameCell({ item, name }: { item: PurchaseOrderItem; name: string }) {
  return (
    <>
      {name}
      {item.job_reservation ? <JobReservationLink job={item.job_reservation} /> : null}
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
