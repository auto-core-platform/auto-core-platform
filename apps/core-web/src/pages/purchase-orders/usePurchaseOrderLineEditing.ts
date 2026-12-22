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

  /** Saves still running; "send" and "mark as sent" wait for them. */
  const runningSaveRef = useRef<Promise<unknown> | undefined>(undefined);

  /** Lines whose last save failed, until the user opens their quantity again. */
  const failedSaveRef = useRef(new Set<string>());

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
      failedSaveRef.current.delete(snapshot.itemId)
      try {
        await updateItemRef.current.mutateAsync({
          orderId: id,
          itemId: snapshot.itemId,
          updates: { quantity: snapshot.quantity },
        })
      } catch (error: unknown) {
        failedSaveRef.current.add(snapshot.itemId)
        throw error
      }
      if (confirmSave) {
        toast.success(t("purchaseOrders.detail.toast.quantityUpdated", { qty: formatQuantity(snapshot.quantity) }))
      }
    },
    [id, confirmSave, t],
  )

  const { saveStatus, triggerAutoSave } = useDebouncedAutoSave({
    enabled: canSaveLines,
    save: saveLineQuantity,
  })

  const saveNow = (snapshot: { itemId: string; quantity: number }) => {
    const running = Promise.all([runningSaveRef.current, triggerAutoSave(snapshot, { immediate: true })])
    runningSaveRef.current = running
    void running.finally(() => {
      if (runningSaveRef.current === running) runningSaveRef.current = undefined
    })
  }

  const editingItem = po?.items.find((item: PurchaseOrderItem) => item.id === editingItemId);
  const editingQtyError =
    editingItem && editingQty.trim() !== "" ? readLineQuantity(editingItem, editingQty).error : null;

  const startEditing = (item: PurchaseOrderItem) => {
    failedSaveRef.current.delete(item.id);
    setEditingItemId(item.id);
    setEditingQty(formatQuantityInput(item.quantity));
  };

  const cancelEditing = () => {
    setEditingItemId(null);
    setEditingQty("");
  };

  const commitEditingQty = (itemId: string) => {
    const item = po?.items.find((i: PurchaseOrderItem) => i.id === itemId);
    if (!item) return;

    const qty = readLineQuantity(item, editingQty).value;
    if (qty === null) return;

    if (qty === item.quantity) {
      cancelEditing();
      return;
    }

    if (qty < item.quantity_received) {
      toast.error(t("purchaseOrders.detail.toast.invalidQuantity"), {
        description: t("purchaseOrders.detail.toast.cannotReduceBelowReceived", {
          received: formatQuantity(item.quantity_received),
        }),
      });
      cancelEditing();
      return;
    }

    if (!id) return;
    saveNow({ itemId, quantity: qty });
    cancelEditing();
  };

  const blurEditingQty = (item: PurchaseOrderItem) => {
    if (editingQty && editingQty !== formatQuantityInput(item.quantity)) {
      commitEditingQty(item.id);
    } else {
      cancelEditing();
    }
  };

  const hasFailedSave = () => po?.items.some((item: PurchaseOrderItem) => failedSaveRef.current.has(item.id)) ?? false;

  const confirmSaved = async () => {
    await runningSaveRef.current;
    if (!hasFailedSave()) return true;
    toast.error(t("purchaseOrders.detail.toast.quantityNotSaved"));
    return false;
  };

  /**
   * Commits an open field. Resolves `false` when a quantity was not saved, so nothing must be sent.
   * Returns undefined when there is nothing to wait for, so callers can skip awaiting.
   */
  const flushPendingEdit = () => {
    if (editingItemId) commitEditingQty(editingItemId);
    if (runningSaveRef.current || hasFailedSave()) return confirmSaved();
  };

  return {
    editingItemId,
    editingQty,
    editingQtyError,
    editingQtyInputRef,
    saveStatus,
    startEditing,
    cancelEditing,
    changeEditingQty: setEditingQty,
    commitEditingQty,
    blurEditingQty,
    flushPendingEdit,
  };
}

export type PurchaseOrderLineEditing = ReturnType<typeof usePurchaseOrderLineEditing>;
