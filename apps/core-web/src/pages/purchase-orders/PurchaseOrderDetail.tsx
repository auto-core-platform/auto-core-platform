import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useNavigate, useParams } from "react-router-dom";
import {
  usePurchaseOrder,
  useMarkPOSent,
} from "@/api/purchase-orders";
import { useUnbilledReceipts } from "@/api/usePurchaseInvoices";
import { deliveredUnbilledCount } from "@/features/purchase-bills/billed-goods";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
import {
  DisabledReason,
  disabledReasonDescribedBy,
} from "@/components/ui/disabled-reason";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/error-utils";
import { InfoHint } from "@/components/ui/info-hint";
import {
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { DiscardGuardDialog } from "@/components/ui/discard-changes-dialog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import type { PurchaseOrder } from "@/api/types";
import { ensureNamespaceLoaded } from "@/lib/i18n";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import {
  isSentPurchaseOrder,
  purchaseOrderReplacePartActionId,
} from "@/features/actions/purchasing-vendor-actions";
import { useActionParamDispatch } from "@/features/actions/use-action-dialog-param";
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator";
import type { DocumentNotice } from "@/components/document/DocumentNotices";
import type { PageAction } from "@/components/page/page-actions";
import { PageCard } from "@/components/page/PageCard";
import { RecordPage } from "@/components/page/RecordPage";
import { useStableRun } from "@/features/actions/use-stable-run";
import { usePageBreadcrumbs } from "@/hooks/usePageBreadcrumbs";
import { RecordState } from "@/components/page/RecordState";
import { StatusBadge } from "@/components/status/StatusBadge";
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths";
import { useStatusLabel } from "@/lib/i18n/enum-labels";
import { countMissingCost, MissingCostNotice } from "./MissingCostNotice";
import { OrderFilesCard } from "./order-files/OrderFilesCard";
import { PurchaseOrderSendDialog } from "./PurchaseOrderSendDialog";
import { PurchaseOrderSide } from "./PurchaseOrderSide";
import { usePurchaseOrderFacts } from "./use-purchase-order-facts";
import { usePurchaseOrderSteps } from "./use-purchase-order-steps";
import { usePurchaseOrderTotals } from "./use-purchase-order-totals";
import { WithoutOrderBadge } from "./WithoutOrderBadge";
import { QuickAddBar } from "./PurchaseOrderQuickAdd";
import { PurchaseOrderEditGate } from "./PurchaseOrderEditGate";
import {
  usePurchaseOrderEditAccess,
  type PurchaseOrderEditAccess,
} from "./usePurchaseOrderEditAccess";
import {
  OverDeliveryHint,
  hasUndecidedExcess,
  overDeliveryExcess,
} from "./ReceiveOverDelivery";
import { ReceiveWarehouseSelect } from "./ReceiveWarehouseSelect";
import { useReceiveWarehouse } from "./receive-warehouse";
import {
  ReceiveDocumentFields,
  useReceiveDocument,
} from "./ReceiveDocumentFields";
import { LineItemsTable } from "./PurchaseOrderLineItems";
import { ReceiveAllButton, ReceiveLines } from "./ReceiveGoodsLines";
import { ReceiveScanField } from "./ReceiveScanField";
import { useReceiveEntry } from "./useReceiveEntry";
import { receiptLines, receiveBlockedReason } from "./receive-request";
import { useDeliveryTargets } from "@/api/purchase-deliveries";
import { usePurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";
import {
  useMergeFeedback,
  usePurchaseOrderQuickAdd,
} from "./usePurchaseOrderQuickAdd";
import { useReceiveSubmit } from "./useReceiveSubmit";
import { useReceiveComplaints } from "./useReceiveComplaints";
import { ReceiveComplaintFields, ReceiveWrongParts } from "./ReceiveComplaintFields";
import { BookedDeliveryNoteWarning } from "@/components/inventory/BookedDeliveryNoteWarning";
import { ReplacementDialog } from "./ReplacementDialog";
import {
  ReplacementLineActionsContext,
  type ReplacementLineActions,
} from "./replacement-line-actions";
import { usePartReplacement } from "./usePartReplacement";
import { formatDate } from "@/lib/format";
import { PurchaseOrderCancelDialog } from "./PurchaseOrderCancelDialog";
import { PartCancellationsCard } from "@/features/part-cancellations/PartCancellationsCard";
import { guardDateSave } from "@/components/ui/date-guard";

/** Palette handoff: opens a dialog once `ready`; a not-yet-ready action keeps its `?action=` param. */
function openWhen(ready: boolean, open: (open: boolean) => void) {
  return () => {
    if (!ready) return false;
    open(true);
    return true;
  };
}

function usePurchaseOrderActionParams(
  po: PurchaseOrder | undefined,
  setReceiveOpen: (open: boolean) => void,
  setSendOpen: (open: boolean) => void,
  itemInputRef: React.RefObject<HTMLInputElement | null>,
) {
  const poLoaded = Boolean(po);
  const [isCancelOpen, setCancelOpen] = useState(false);
  const replacement = usePartReplacement(po);
  const openReplacement = replacement.open;
  const editAccess = usePurchaseOrderEditAccess(po);
  const { canUnlock, setConfirmOpen } = editAccess;
  const dispatch = useCallback(
    (actionId: string) => {
      const handlers: Record<string, () => boolean> = {
        [ENTITY_ACTION_IDS.purchaseOrderReceive]: openWhen(true, setReceiveOpen),
        [ENTITY_ACTION_IDS.purchaseOrderSend]: openWhen(poLoaded, setSendOpen),
        [ENTITY_ACTION_IDS.purchaseOrderCancel]: openWhen(po !== undefined && isSentPurchaseOrder(po), setCancelOpen),
        [ENTITY_ACTION_IDS.purchaseOrderEdit]: openWhen(canUnlock, setConfirmOpen),
        // The search input mounts only after the order leaves the skeleton.
        [ENTITY_ACTION_IDS.purchaseOrderQuickAdd]: () => {
          const input = itemInputRef.current;
          if (!poLoaded || !input) return false;
          input.focus();
          return true;
        },
      };
      const replaced = po?.items.find((item) => purchaseOrderReplacePartActionId(item.id) === actionId);
      if (replaced) {
        openReplacement(replaced.id);
        return true;
      }
      return handlers[actionId]?.() ?? false;
    },
    [
      canUnlock,
      itemInputRef,
      openReplacement,
      po,
      poLoaded,
      setCancelOpen,
      setConfirmOpen,
      setReceiveOpen,
      setSendOpen,
    ],
  );

  useActionParamDispatch(dispatch);
  const openSend = useCallback(() => setSendOpen(true), [setSendOpen]);
  const openCancel = useCallback(() => setCancelOpen(true), []);
  return { ...editAccess, openSend, openCancel, isCancelOpen, setCancelOpen, replacement };
}

function usePurchaseOrderUnbilledCount(po: PurchaseOrder | undefined) {
  const { data: unbilledItems = [] } = useUnbilledReceipts(po?.vendor_id, undefined, { purchaseOrderId: po?.id });
  return deliveredUnbilledCount(unbilledItems, po?.order_number);
}

async function markPurchaseOrderSent(
  orderId: string,
  lineEditing: ReturnType<typeof usePurchaseOrderLineEditing>,
  markAsSent: ReturnType<typeof useMarkPOSent>,
  t: TFunction<"finance">,
) {
  const pendingSave = lineEditing.flushPendingEdit();
  if (pendingSave && !(await pendingSave)) return;
  toast.promise(markAsSent.mutateAsync(orderId), {
    loading: t("purchaseOrders.detail.toast.markingSent"),
    success: t("purchaseOrders.detail.toast.markedSent"),
    error: t("purchaseOrders.detail.toast.markSentFailed"),
  });
}

/** "Mark as sent" counts as pending from the click on, including the wait for a quantity save. */
function useMarkAsSent(orderId: string, lineEditing: ReturnType<typeof usePurchaseOrderLineEditing>) {
  const { t } = useTranslation("finance");
  const markAsSent = useMarkPOSent();
  const [isWaiting, setWaiting] = useState(false);
  const busyRef = useRef(false);
  const run = useStableRun(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setWaiting(true);
    try {
      await markPurchaseOrderSent(orderId, lineEditing, markAsSent, t);
    } finally {
      busyRef.current = false;
      setWaiting(false);
    }
  });
  const start = useCallback(() => void run(), [run]);
  return { run: start, isPending: isWaiting || markAsSent.isPending };
}

/** AUT-3294: the vendor still has the version from before a change or cancellation; sending it again settles it. */
function useSupplierNotice(po: PurchaseOrder, resend: PageAction | undefined): DocumentNotice | null {
  const { t } = useTranslation("finance");
  if (!po.supplier_change_pending) return null;
  const key = po.status === "CANCELLED" ? "cancelled" : "changed";
  return {
    id: "supplier-outdated",
    tone: "warning",
    content: <span data-testid="po-supplier-outdated">{t(`purchaseOrders.detail.supplierOutdated.${key}`)}</span>,
    action: resend ? (
      <Button type="button" variant="outline" size="sm" data-action-id={resend.id} onClick={resend.run}>
        {resend.label}
      </Button>
    ) : undefined,
  };
}

function usePurchaseOrderNotices(po: PurchaseOrder, actions: readonly PageAction[]): DocumentNotice[] {
  const { t } = useTranslation("finance");
  const supplier = useSupplierNotice(po, actions.find(({ id }) => id === ENTITY_ACTION_IDS.purchaseOrderResend));
  const cancelled: DocumentNotice | null =
    po.status === "CANCELLED"
      ? {
          id: "cancelled",
          tone: "info",
          content: (
            <span data-testid="po-cancelled-note">
              {t("purchaseOrders.detail.cancelledNote", {
                date: po.cancelled_at ? formatDate(po.cancelled_at) : "–",
                reason: po.cancel_reason ?? "–",
              })}
            </span>
          ),
        }
      : null;
  const missingCost: DocumentNotice | null =
    po.status === "DRAFT" && countMissingCost(po.items) > 0
      ? { id: "missing-cost", tone: "warning", content: <MissingCostNotice items={po.items} context="markSent" /> }
      : null;
  return [supplier, cancelled, missingCost].filter((notice) => notice !== null);
}

/** Marks beside the status: bought without an order, and what a draft without lines still needs. */
function OrderBadges({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  return (
    <>
      <WithoutOrderBadge withoutOrder={po.without_order} />
      {po.status === "DRAFT" && po.items.length === 0 && (
        <InfoHint label={t("purchaseOrders.detail.noItemsHintLabel")} data-testid="po-no-items-hint">
          {t("purchaseOrders.detail.noItemsHint")}
        </InfoHint>
      )}
    </>
  );
}

/** The line table, the dialogs and the steps of the order, which open and save each other. */
function usePurchaseOrderPage(po: PurchaseOrder) {
  const [isReceiveDialogOpen, setIsReceiveDialogOpen] = useState(false);
  const [isSendDialogOpen, setIsSendDialogOpen] = useState(false);
  const mergeFeedback = useMergeFeedback();
  const quickAdd = usePurchaseOrderQuickAdd({ po, id: po.id, onMerged: mergeFeedback.triggerMergeFeedback });
  const lineEditing = usePurchaseOrderLineEditing(po, po.id);
  const saveLines = useStableRun(lineEditing.flushPendingEdit);
  const markAsSent = useMarkAsSent(po.id, lineEditing);
  const page = usePurchaseOrderActionParams(po, setIsReceiveDialogOpen, setIsSendDialogOpen, quickAdd.itemInputRef);
  const { openSend, openCancel } = page;
  const handlers = useMemo(
    () => ({
      onSend: openSend,
      onCancel: openCancel,
      onReceive: () => setIsReceiveDialogOpen(true),
      onMarkAsSent: markAsSent.run,
    }),
    [openSend, openCancel, markAsSent.run],
  );
  const unbilledCount = usePurchaseOrderUnbilledCount(po);
  const { actions, setFileActions } = usePurchaseOrderSteps(po, {
    unbilledCount,
    isMarkingSent: markAsSent.isPending,
    handlers,
  });
  return {
    page, actions, setFileActions, unbilledCount, quickAdd, mergeFeedback, lineEditing, saveLines,
    markSent: markAsSent.run,
    sendDialog: { open: isSendDialogOpen, onOpenChange: setIsSendDialogOpen },
    receiveDialog: { open: isReceiveDialogOpen, onOpenChange: setIsReceiveDialogOpen },
  };
}

function PurchaseOrderRecord({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  const order = usePurchaseOrderPage(po);
  const { page, actions, lineEditing } = order;
  const statusLabel = useStatusLabel(po.status);

  return (
    <>
      <RecordPage
        back={{ to: APP_ROUTE_PATHS.purchaseOrders, label: t("purchaseOrders.detail.backToList") }}
        title={po.order_number}
        status={<StatusBadge status={po.status} />}
        statusLabel={t("purchaseOrders.detail.statusMenu", { status: statusLabel })}
        badges={<OrderBadges po={po} />}
        saveState={po.status === "DRAFT" ? <DocumentSaveIndicator status={lineEditing.saveStatus} /> : null}
        actions={actions}
        facts={usePurchaseOrderFacts(po)}
        notices={usePurchaseOrderNotices(po, actions)}
        totals={usePurchaseOrderTotals(po)}
        sideLabel={t("purchaseOrders.detail.sideLabel")}
        side={<PurchaseOrderSide po={po} unbilledCount={order.unbilledCount} />}
      >
        <OrderFilesCard po={po} beforeAction={order.saveLines} onActions={order.setFileActions} />
        <LineItemsCard
          po={po}
          quickAdd={order.quickAdd}
          mergeFeedback={order.mergeFeedback}
          lineEditing={lineEditing}
          editAccess={page}
          lineActions={page.replacement.lineActions}
        />
        <PartCancellationsCard purchaseOrderId={po.id} />
      </RecordPage>

      <PurchaseOrderSendDialog
        {...order.sendDialog}
        po={po}
        beforeSend={lineEditing.flushPendingEdit}
        onMarkOnly={order.markSent}
      />
      <PurchaseOrderCancelDialog open={page.isCancelOpen} onOpenChange={page.setCancelOpen} po={po} />
      <ReplacementDialog po={po} itemId={page.replacement.itemId} onClose={page.replacement.close} />
      <ReceiveGoodsDialog {...order.receiveDialog} po={po} />
    </>
  );
}

export default function PurchaseOrderDetail() {
  const { t } = useTranslation("finance");
  useEffect(() => {
    void ensureNamespaceLoaded("finance");
  }, []);

  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error, refetch } = usePurchaseOrder(id!);
  useDocumentTitle(data?.order_number);
  usePageBreadcrumbs({ listPath: APP_ROUTE_PATHS.purchaseOrders, currentLabel: data?.order_number ?? t("purchaseOrders.detail.breadcrumbFallback") });
  return (
    <RecordState
      query={{ data, isPending: isLoading, error, refetch }}
      back={{ to: APP_ROUTE_PATHS.purchaseOrders, label: t("purchaseOrders.detail.backToList") }}
      notFound={t("purchaseOrders.detail.notFound")}
      failed={t("purchaseOrders.detail.loadError")}
    >
      {(po) => <PurchaseOrderRecord key={po.id} po={po} />}
    </RecordState>
  );
}

function LineItemsCard({
  po,
  quickAdd,
  mergeFeedback,
  lineEditing,
  editAccess,
  lineActions,
}: {
  po: PurchaseOrder;
  quickAdd: ReturnType<typeof usePurchaseOrderQuickAdd>;
  mergeFeedback: ReturnType<typeof useMergeFeedback>;
  lineEditing: ReturnType<typeof usePurchaseOrderLineEditing>;
  editAccess: PurchaseOrderEditAccess;
  lineActions: ReplacementLineActions | null;
}) {
  const { t } = useTranslation("finance");
  return (
    <PageCard title={t("purchaseOrders.detail.lineItems")} action={<PurchaseOrderEditGate access={editAccess} />} flush>
      {editAccess.editable && <QuickAddBar quickAdd={quickAdd} />}
      <ReplacementLineActionsContext.Provider value={lineActions}>
        <LineItemsTable
          po={po}
          highlightedRowId={mergeFeedback.highlightedRowId}
          poppedQtyRowId={mergeFeedback.poppedQtyRowId}
          editing={lineEditing}
          editable={editAccess.editable}
        />
      </ReplacementLineActionsContext.Provider>
    </PageCard>
  );
}

function ReceiveGoodsDialog({
  open,
  onOpenChange,
  po,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  po: PurchaseOrder;
}) {
  const { t } = useTranslation("finance");
  const entry = useReceiveEntry(po.items);
  const navigate = useNavigate();
  const { locations, warehouses, needsWarehouse, warehouseId, setWarehouseId } =
    useReceiveWarehouse(open);
  const { data: targets } = useDeliveryTargets(po.id, open);
  const receiveDocument = useReceiveDocument();
  const targetWarehouse =
    warehouses.find((warehouse) => warehouse.id === warehouseId) ??
    (warehouses.length === 1 ? warehouses[0] : undefined);

  // Complained units are booked apart, so the rest of the dialog works with the good units.
  const complaints = useReceiveComplaints(po.items, entry.quantities);
  const { hasQuantity } = complaints;
  const undecided = hasUndecidedExcess(po.items, complaints.good, entry.decisions);
  const receipt = useReceiveSubmit({
    open,
    input: JSON.stringify([entry.texts, entry.prices.texts, entry.decisions, warehouseId, receiveDocument.payload, complaints.payload]),
    invalidReason: receiveBlockedReason(t, {
      needsWarehouse,
      warehouseId,
      invalid: complaints.invalid,
      invalidPrice: entry.prices.invalid(entry.quantities),
      hasQuantity,
      undecided,
    }),
    offlineHint: t("purchaseOrders.detail.receiveDialog.offlineQueued"),
    deliveryNoteNumber: receiveDocument.values.deliveryNoteNumber,
    submitLabel: t("actions.confirmReceipt"),
  });
  const hasExcess = po.items.some(
    (item) => overDeliveryExcess(item, complaints.good[item.id] ?? 0) > 0,
  );

  // Every close empties the dialog, so an unbooked input never reaches the next delivery.
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      entry.reset();
      receiveDocument.reset();
      complaints.reset();
    }
    onOpenChange(next);
  };

  const handleSubmit = () => {
    receipt.submit(
      {
        orderId: po.id,
        items: receiptLines(po.items, { ...entry, quantities: complaints.good }, targets, warehouseId),
        ...complaints.pricedPayload(entry.prices.priceFields),
        ...receiveDocument.payload,
        ...(needsWarehouse ? { warehouseRootId: warehouseId } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("purchaseOrders.detail.toast.received"), {
            action: {
              label: t("purchaseOrders.detail.toast.createBill"),
              onClick: () =>
                navigate(
                  `/purchase-bills/new?vendorId=${po.vendor_id}&poId=${po.id}`,
                ),
            },
          });
          handleOpenChange(false);
        },
        onError: (error) => {
          toast.error(
            getErrorMessage(
              error,
              t("purchaseOrders.detail.toast.receiveFailed"),
            ),
          );
        },
      },
    );
  };

  return (
    <DiscardGuardDialog
      isOpen={open}
      // Entered quantities: Escape, a click outside and the close button ask first.
      extras={() => [
        [entry.texts, complaints.complaints, complaints.wrongParts],
        [{}, {}, []],
      ]}
      onOpenChange={handleOpenChange}
      fullScreenOnPhone
      className="max-w-3xl"
    >
      <DialogHeader>
        <DialogTitle>
          {t("purchaseOrders.detail.receiveDialog.title", {
            orderNumber: po.order_number,
          })}
        </DialogTitle>
      </DialogHeader>

      <ReceiveScanField entry={entry} />

      <ReceiveWarehouseSelect
        warehouses={warehouses}
        value={warehouseId}
        onChange={setWarehouseId}
      />
      <ReceiveAllButton items={po.items} onFill={entry.setTexts} />

      <div className="py-4">
        <ReceiveLines
          items={entry.visibleItems}
          texts={entry.texts}
          quantities={complaints.good}
          decisions={entry.decisions}
          prices={entry.prices.texts}
          onPrice={entry.prices.setPrice}
          warehouseName={targetWarehouse?.name ?? null}
          needsWarehouse={needsWarehouse}
          targets={targets}
          warehouseId={warehouseId}
          scanned={entry.scanned}
          isRetry={receipt.isRetry}
          onQuantity={entry.setQuantity}
          onDecision={entry.setDecision}
          renderComplaint={(item, full) => (
            <ReceiveComplaintFields
              item={item}
              surplusOnly={full}
              draft={complaints.complaints[item.id]}
              delivered={entry.quantities}
              onChange={complaints.setComplaint}
            />
          )}
        />
      </div>

      <ReceiveWrongParts drafts={complaints.wrongParts} onChange={complaints.setWrongParts} />

      {hasExcess && !receipt.isRetry && (
        <OverDeliveryHint undecided={undecided} />
      )}

      <MissingCostNotice items={entry.prices.priced()} context="receive" />

      <ReceiveDocumentFields
        values={receiveDocument.values}
        orderedAt={po.createdAt}
        onChange={receiveDocument.setValues}
      />
      <BookedDeliveryNoteWarning booked={receipt.booked} />

      <DialogFooter>
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => handleOpenChange(false)}
        >
          {t("actions.cancel")}
        </Button>
        <div className="grid gap-1 sm:justify-items-end">
          <SubmitButtonPending
            pending={receipt.isPending}
            label={receipt.submitLabel}
            onClick={guardDateSave(handleSubmit)}
            disabled={locations.isLoading || receipt.blockedReason !== null}
            describedBy={disabledReasonDescribedBy(
              "receive-confirm-reason",
              receipt.reasonLine,
            )}
            className="min-h-11"
          />
          <DisabledReason
            id="receive-confirm-reason"
            reason={receipt.reasonLine}
          />
        </div>
      </DialogFooter>
    </DiscardGuardDialog>
  );
}
