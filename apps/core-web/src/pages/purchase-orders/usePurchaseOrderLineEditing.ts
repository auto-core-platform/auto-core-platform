import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useUpdatePOItem } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { formatQuantity, formatQuantityInput } from "@/lib/format";
import { checkQuantity } from "./quantity-input";

/** The typed text of the line editor; the stored quantity stays valid for its own line. */
function readLineQuantity(item: PurchaseOrderItem, text: string) {
  return checkQuantity(text, item.catalog_item?.unit, Number(item.quantity));
}

export function usePurchaseOrderLineEditing(
  po: PurchaseOrder | undefined,
  id: string | undefined,
) {
  const { t } = useTranslation("finance");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingQty, setEditingQty] = useState<string>("");
  const editingQtyInputRef = useRef<HTMLInputElement | null>(null);

  const updateItem = useUpdatePOItem();
  const updateItemRef = useRef(updateItem);

  useEffect(() => {
    updateItemRef.current = updateItem;
  });

  useEffect(() => {
    if (!editingItemId) return;

    const frame = requestAnimationFrame(() => {
      editingQtyInputRef.current?.focus();
      editingQtyInputRef.current?.select();
    });

    return () => cancelAnimationFrame(frame);
  }, [editingItemId]);

  // Lines of SENT/PARTIAL orders are only editable after the unlock, so saving is allowed there too.
  const canSaveLines = po !== undefined && po.status !== "COMPLETED" && po.status !== "CANCELLED";
  // Drafts show the save indicator; for a sent order the vendor already has it, so confirm explicitly.
  const confirmSave = po !== undefined && po.status !== "DRAFT";

  const saveLineQuantity = useCallback(
    async (snapshot: { itemId: string; quantity: number }) => {
      if (!id) return
      await updateItemRef.current.mutateAsync({
        orderId: id,
        itemId: snapshot.itemId,
        updates: { quantity: snapshot.quantity },
      })
      if (confirmSave) {
        toast.success(t("purchaseOrders.detail.toast.quantityUpdated", { qty: formatQuantity(snapshot.quantity) }))
      }
    },
    [id, confirmSave, t],
  )

  const { saveStatus, triggerAutoSave, clearPendingSave } = useDebouncedAutoSave({
    enabled: canSaveLines,
    save: saveLineQuantity,
    shouldSave: (snapshot) => Number.isFinite(snapshot.quantity) && snapshot.quantity > 0,
  })

  const editingItem = po?.items.find((item: PurchaseOrderItem) => item.id === editingItemId);
  const editingQtyError =
    editingItem && editingQty.trim() !== "" ? readLineQuantity(editingItem, editingQty).error : null;

  const startEditing = (item: PurchaseOrderItem) => {
    setEditingItemId(item.id);
    setEditingQty(formatQuantityInput(item.quantity));
  };

  const cancelEditing = () => {
    setEditingItemId(null);
    setEditingQty("");
  };

  const changeEditingQty = (item: PurchaseOrderItem, value: string) => {
    setEditingQty(value)
    const qty = readLineQuantity(item, value).value
    // While typing "1.000" an earlier "1" may still wait: drop it when the text now means no change.
    if (qty === null || qty === item.quantity) return clearPendingSave()
    // A sent order already reached the vendor: save only on commit, not for every pause while typing.
    if (confirmSave) return
    triggerAutoSave({ itemId: item.id, quantity: qty })
  };

  const commitEditingQty = (itemId: string) => {
    const item = po?.items.find((i: PurchaseOrderItem) => i.id === itemId);
    if (!item) return;

    const qty = readLineQuantity(item, editingQty).value;
    if (qty === null) return;

    if (qty < item.quantity_received) {
      toast.error(t("purchaseOrders.detail.toast.invalidQuantity"), {
        description: t("purchaseOrders.detail.toast.cannotReduceBelowReceived", {
          received: formatQuantity(item.quantity_received),
        }),
      });
      clearPendingSave();
      cancelEditing();
      return;
    }

    if (!id) return;
    triggerAutoSave({ itemId, quantity: qty }, { immediate: true });
    cancelEditing();
  };

  const blurEditingQty = (item: PurchaseOrderItem) => {
    if (editingQty && editingQty !== formatQuantityInput(item.quantity)) {
      commitEditingQty(item.id);
    } else {
      cancelEditing();
    }
  };

  // Returns undefined when there is nothing to flush so callers can skip awaiting.
  const flushPendingEdit = () => {
    if (!editingItem) return;
    const quantity = readLineQuantity(editingItem, editingQty).value;
    if (quantity !== null) {
      return triggerAutoSave({ itemId: editingItem.id, quantity }, { immediate: true });
    }
  };

  return {
    editingItemId,
    editingQty,
    editingQtyError,
    editingQtyInputRef,
    saveStatus,
    startEditing,
    cancelEditing,
    changeEditingQty,
    commitEditingQty,
    blurEditingQty,
    flushPendingEdit,
  };
}

export type PurchaseOrderLineEditing = ReturnType<typeof usePurchaseOrderLineEditing>;
