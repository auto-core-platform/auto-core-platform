import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useNavigate } from "react-router-dom";
import { useOrderFiles, type OrderFiles } from "@/api/order-files";
import type { PurchaseOrder } from "@/api/types";
import { useRecordActions, type PageActionPlace, type PageStep } from "@/components/page/page-actions";
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from "@/features/actions/entity-action";
import type { OrderFileAction } from "@/features/actions/order-file-actions";
import {
  createPurchaseOrderDetailActions,
  setPurchaseOrderDetailMarkSent,
  type PurchaseOrderActionContext,
  type PurchaseOrderDetailActionRecord,
} from "@/features/actions/purchasing-vendor-actions";
import { usePurchaseOrderPdfView } from "./purchase-order-pdf-view";
import { usePurchaseOrderDelete } from "./usePurchaseOrderDelete";

type Step = PageStep<PurchaseOrderDetailActionRecord, PurchaseOrderActionContext>;
type StepAction = EntityActionDefinition<PurchaseOrderDetailActionRecord, PurchaseOrderActionContext>;

/** What comes next in each state; a cancelled order, and a completed one with every receipt billed, has nothing left. */
function nextStep(status: PurchaseOrder["status"], unbilledCount: number): "send" | "receive" | "createBill" | null {
  if (status === "DRAFT") return "send";
  if (status === "SENT" || status === "PARTIAL") return "receive";
  return status === "COMPLETED" && unbilledCount > 0 ? "createBill" : null;
}

/** Why a draft can neither be sent nor marked as sent (AUT-2574: an inactive vendor). */
function sendBlockedReason(po: PurchaseOrder, t: TFunction<"finance">): string | null {
  if (po.status !== "DRAFT") return null;
  if (po.vendor?.is_active === false) return t("purchaseOrders.detail.vendorInactiveReason");
  return po.items.length === 0 ? t("purchaseOrders.detail.noItemsReason") : null;
}

/** The first file of a draft that is not at the supplier yet and can go now: download it, then report the upload (AUT-4579). */
function nextFileActionId(po: PurchaseOrder, overview: OrderFiles | undefined, actions: readonly OrderFileAction[]): string | null {
  if (po.status !== "DRAFT" || !overview?.perFile) return null;
  const { purchaseOrderOrderFileDownload, purchaseOrderOrderFileConfirm } = ENTITY_ACTION_IDS;
  const ready = new Set(actions.filter((action) => action.isEnabled(undefined)).map(({ id }) => id));
  const nextIds = overview.files
    .filter(({ uploadedAt, changed }) => !uploadedAt || changed)
    .map(({ needsDownload, settingId }) => `${needsDownload ? purchaseOrderOrderFileDownload : purchaseOrderOrderFileConfirm}.${settingId.replaceAll("-", "")}`);
  return nextIds.find((id) => ready.has(id)) ?? null;
}

/** Steps of the order files: the next one is the main button, reporting an upload changes the state, the rest are papers. */
function fileSteps(actions: readonly OrderFileAction[], nextId: string | null): Step[] {
  return actions
    .filter((action) => action.isEnabled(undefined))
    .map((action) => {
      if (action.id === nextId) return { place: "main", action: action as StepAction };
      const place: PageActionPlace = action.id.startsWith(ENTITY_ACTION_IDS.purchaseOrderOrderFileConfirm) ? "status" : "documents";
      // Several files stand in one menu: each entry names its brand.
      return { place, action: { ...action, label: action.paletteLabel ?? action.label } as StepAction };
    });
}

type Handlers = Pick<PurchaseOrderActionContext, "onSend" | "onCancel" | "onReceive"> & { onMarkAsSent: () => void };

const nothing = () => {};

/** Every step of the order with its place. The handlers must be stable: a new one is published to Cmd+K again. */
export function usePurchaseOrderSteps(
  po: PurchaseOrder,
  { unbilledCount, isMarkingSent, handlers }: { unbilledCount: number; isMarkingSent: boolean; handlers: Handlers },
) {
  const { t } = useTranslation("finance");
  const navigate = useNavigate();
  const onViewPdf = usePurchaseOrderPdfView();
  const onDeleteOrder = usePurchaseOrderDelete(po.id);
  const { onSend, onCancel, onReceive, onMarkAsSent } = handlers;
  const overview = useOrderFiles(po.id).data;
  // AUT-4579: files per brand replace send and mark as sent.
  const perFile = overview?.perFile === true;
  const [fileActions, setFileActions] = useState<readonly OrderFileAction[]>([]);

  const record = useMemo(() => ({ ...po, unbilledCount, perFile }), [po, unbilledCount, perFile]);
  const context = useMemo<PurchaseOrderActionContext>(
    () => ({
      navigate, onMarkAsSent, onSend, onCancel, onReceive, onViewPdf, onDeleteOrder,
      // The line table and the receipts card own these steps; the menus do not show them.
      onQuickAdd: nothing, onEdit: nothing, onDeleteItem: nothing, onReplacePart: nothing, onUndoReplacement: nothing,
      onReverseReceipt: nothing, onCorrectReceipt: nothing,
    }),
    [navigate, onMarkAsSent, onSend, onCancel, onReceive, onViewPdf, onDeleteOrder],
  );

  const steps = useMemo<Step[]>(() => {
    const actions = createPurchaseOrderDetailActions(t, unbilledCount, po.status, po.supplier_change_pending);
    const next = nextStep(po.status, unbilledCount);
    const placeOf = (step: typeof next): PageActionPlace => (step === next ? "main" : "more");
    const sendBlocked = sendBlockedReason(po, t);
    return [
      { place: placeOf("send"), action: actions.send, reason: sendBlocked },
      { place: placeOf("receive"), action: actions.receive, reason: po.items.length === 0 ? t("purchaseOrders.detail.noItemsReason") : null },
      // Nothing was received and nothing will be: a cancelled order needs no blocked entry.
      ...(po.status === "CANCELLED" && unbilledCount === 0 ? [] : [{ place: placeOf("createBill"), action: actions.createBill }]),
      { place: "status", action: actions.markAsSent, reason: sendBlocked, loading: isMarkingSent },
      { place: "status", action: actions.cancel },
      { place: "documents", action: actions.viewPdf },
      ...fileSteps(fileActions, nextFileActionId(po, overview, fileActions)),
      { place: "more", action: actions.resend },
      { place: "more", action: { ...actions.remove, label: t("purchaseOrders.detail.deleteDraft") } },
    ];
  }, [t, po, unbilledCount, isMarkingSent, fileActions, overview]);

  useEffect(() => {
    setPurchaseOrderDetailMarkSent({ orderId: po.id, run: onMarkAsSent });
    return () => setPurchaseOrderDetailMarkSent(null);
  }, [po.id, onMarkAsSent]);

  const actions = useRecordActions("purchase_order", { record, context, steps, name: po.order_number, busy: isMarkingSent });
  return { actions, setFileActions };
}
