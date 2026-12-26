import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useUpdatePOItem } from "@/api/purchase-orders";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { formatQuantity, formatQuantityInput } from "@/lib/format";
import { getSaveErrorMessage } from "@/lib/save-error-message";
import {
  isBilledNotReceivedError,
  saveOfferingComplaint,
  useBilledGoodsComplaint,
} from "./BilledGoodsComplaint";
import { checkQuantity } from "./quantity-input";
import { useLineSaveGate } from "./use-line-save-gate";

/** The typed text of the line editor; the stored quantity stays valid for its own line. */
function readLineQuantity(item: PurchaseOrderItem, text: string) {
  return checkQuantity(text, item.catalog_item?.unit, Number(item.quantity));
}

function showSaveError(title: string, error: unknown) {
  toast.error(title, { description: getSaveErrorMessage(error) });
}

/** Saves one quantity; refused for billed goods, the complaint is offered and repeats the save (AUT-4594). */
function useLineQuantitySave(
  id: string | undefined,
  confirmSave: boolean,
  { record, acknowledge }: ReturnType<typeof useLineSaveGate>,
) {
  const { t } = useTranslation("finance");
  const { t: tc } = useTranslation("common");
  // The autosave's `coverUnsaved`: the repeated save goes around it.
  const coverUnsavedRef = useRef<(() => () => void) | undefined>(undefined);
  const updateItem = useUpdatePOItem();
  const updateItemRef = useRef(updateItem);
  const complaint = useBilledGoodsComplaint();
  const offerComplaintRef = useRef(complaint.offer);

  useEffect(() => {
    updateItemRef.current = updateItem;
    offerComplaintRef.current = complaint.offer;
  });

  const saveLineQuantity = useCallback(
    async (snapshot: { itemId: string; quantity: number }) => {
      if (!id) return;
      const save = async (complaintForBilledGoods?: boolean) => {
        await record(snapshot.itemId, () =>
          updateItemRef.current.mutateAsync({
            orderId: id,
            itemId: snapshot.itemId,
            updates: { quantity: snapshot.quantity, ...(complaintForBilledGoods ? { complaintForBilledGoods } : {}) },
          }),
        );
        if (confirmSave) {
          toast.success(t("purchaseOrders.detail.toast.quantityUpdated", { qty: formatQuantity(snapshot.quantity) }));
        }
      };
      const settle = () => coverUnsavedRef.current?.()();
      await saveOfferingComplaint(save, offerComplaintRef.current, {
        retried: settle,
        retryFailed: (error) => showSaveError(tc("documentSave.error"), error),
        dismissed: () => {
          acknowledge(snapshot.itemId);
          settle();
        },
      });
    },
    [id, confirmSave, record, acknowledge, t, tc],
  );

  // The refusal opens the complaint dialog, so it needs no error toast.
  const onSaveError = useCallback(
    (error: unknown) => {
      if (!isBilledNotReceivedError(error)) showSaveError(tc("documentSave.error"), error);
    },
    [tc],
  );

  return { saveLineQuantity, onSaveError, coverUnsavedRef, complaint };
}

export function usePurchaseOrderLineEditing(
  po: PurchaseOrder | undefined,
  id: string | undefined,
) {
  const { t } = useTranslation("finance");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingQty, setEditingQty] = useState<string>("");
  const editingQtyInputRef = useRef<HTMLInputElement | null>(null);

  const saveGate = useLineSaveGate(po);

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

  const { saveLineQuantity, onSaveError, coverUnsavedRef, complaint } = useLineQuantitySave(id, confirmSave, saveGate)

  const { saveStatus, triggerAutoSave, coverUnsaved } = useDebouncedAutoSave({
    enabled: canSaveLines,
    save: saveLineQuantity,
    onError: onSaveError,
  })

  useEffect(() => {
    coverUnsavedRef.current = coverUnsaved;
  });

  const editingItem = po?.items.find((item: PurchaseOrderItem) => item.id === editingItemId);
  const editingQtyError =
    editingItem && editingQty.trim() !== "" ? readLineQuantity(editingItem, editingQty).error : null;

  const startEditing = (item: PurchaseOrderItem) => {
    saveGate.acknowledge(item.id);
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
    saveGate.track(triggerAutoSave({ itemId, quantity: qty }, { immediate: true }));
    cancelEditing();
  };

  const blurEditingQty = (item: PurchaseOrderItem) => {
    if (editingQty && editingQty !== formatQuantityInput(item.quantity)) {
      commitEditingQty(item.id);
    } else {
      cancelEditing();
    }
  };

  // Commits an open field, then waits for the saves (see useLineSaveGate).
  const flushPendingEdit = () => {
    if (editingItemId) commitEditingQty(editingItemId);
    return saveGate.settle();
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
    complaint,
  };
}

export type PurchaseOrderLineEditing = ReturnType<typeof usePurchaseOrderLineEditing>;
