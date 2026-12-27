import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  allRemaining,
  quantityTexts,
  readReceiveQuantities,
  type ReceiveTexts,
} from "./receive-quantities";
import { ReceiveQuantityButton } from "./ReceiveQuantityButton";
import { PurchaseOrderHeader } from "./PurchaseOrderHeader";
import { MissingCostNotice } from "./MissingCostNotice";
import { OrderFilesCard } from "./order-files/OrderFilesCard";
import { PurchaseOrderSendDialog } from "./PurchaseOrderSendDialog";
import { PurchaseOrderSummaryCards } from "./PurchaseOrderSummaryCards";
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
  type OverDeliveryDecision,
} from "./ReceiveOverDelivery";
import { ReceiveWarehouseSelect } from "./ReceiveWarehouseSelect";
import { useReceiveWarehouse } from "./receive-warehouse";
import { PurchaseOrderReceipts } from "./PurchaseOrderReceipts";
import {
  ReceiveDocumentFields,
  useReceiveDocument,
} from "./ReceiveDocumentFields";
import { PickupLabels } from "@/features/counter-parts/PickupLabels";
import { LineItemsTable } from "./PurchaseOrderLineItems";
import { ReceiveLines } from "./ReceiveGoodsLines";
import { useReceivePrices } from "./receive-prices";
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
import { DetailSkeleton } from "@/components/ui/skeleton-presets";
import { formatDate } from "@/lib/format";
import { PurchaseOrderCancelDialog } from "./PurchaseOrderCancelDialog";
import { PartCancellationsCard } from "@/features/part-cancellations/PartCancellationsCard";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { guardDateSave } from "@/components/ui/date-guard";

function receiveBlockedReason(
  t: TFunction<"finance">,
  state: {
    needsWarehouse: boolean;
    warehouseId: string;
    invalid: boolean;
    invalidPrice: boolean;
    hasQuantity: boolean;
    undecided: boolean;
  },
) {
  if (state.needsWarehouse && !state.warehouseId)
    return t("purchaseOrders.detail.receiveDialog.warehouseRequired");
  if (state.invalid)
    return t("purchaseOrders.detail.receiveDialog.quantityCheck");
  if (state.invalidPrice)
    return t("purchaseOrders.detail.receiveDialog.priceCheck");
  if (!state.hasQuantity)
    return t("purchaseOrders.detail.receiveDialog.quantityRequired");
  return state.undecided
    ? t("purchaseOrders.detail.receiveDialog.overDelivery.pickDecision")
    : null;
}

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

function isPurchaseOrderNotFound(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 404;
}

function purchaseOrderLoadState({
  isLoading,
  error,
  found,
  t,
}: {
  isLoading: boolean;
  error: unknown;
  found: boolean;
  t: TFunction<"finance">;
}) {
  if (isLoading) return <DetailSkeleton label={t("shared.loading")} />;
  const missing = isPurchaseOrderNotFound(error) || (!error && !found);
  if (!error && found) return null;
  const key = missing
    ? "purchaseOrders.detail.notFound"
    : "purchaseOrders.detail.loadError";
  return (
    <Empty>
      <EmptyDescription>{t(key)}</EmptyDescription>
      {missing ? (
        <Button asChild variant="outline" className="min-h-11">
          <Link to="/purchase-orders">
            {t("purchaseOrders.detail.backToList")}
          </Link>
        </Button>
      ) : null}
    </Empty>
  );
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
function useMarkAsSent(
  lineEditing: ReturnType<typeof usePurchaseOrderLineEditing>,
  t: TFunction<"finance">,
) {
  const markAsSent = useMarkPOSent();
  const [isWaiting, setWaiting] = useState(false);
  const busyRef = useRef(false);
  const run = async (orderId: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setWaiting(true);
    try {
      await markPurchaseOrderSent(orderId, lineEditing, markAsSent, t);
    } finally {
      busyRef.current = false;
      setWaiting(false);
    }
  };
  return { run, isPending: isWaiting || markAsSent.isPending };
}

function PurchaseOrderCancelledNote({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  if (po.status !== "CANCELLED") return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="po-cancelled-note">
      {t("purchaseOrders.detail.cancelledNote", {
        date: po.cancelled_at ? formatDate(po.cancelled_at) : "–",
        reason: po.cancel_reason ?? "–",
      })}
    </p>
  );
}

export default function PurchaseOrderDetail() {
  const { t } = useTranslation("finance");
  useEffect(() => {
    void ensureNamespaceLoaded("finance");
  }, []);

  const { id } = useParams<{ id: string }>();
  const { data: po, isLoading, error } = usePurchaseOrder(id!);
  useDocumentTitle(po?.order_number);
  const [isReceiveDialogOpen, setIsReceiveDialogOpen] = useState(false);
  const [isSendDialogOpen, setIsSendDialogOpen] = useState(false);

  const mergeFeedback = useMergeFeedback();
  const quickAdd = usePurchaseOrderQuickAdd({
    po,
    id,
    onMerged: mergeFeedback.triggerMergeFeedback,
  });
  const lineEditing = usePurchaseOrderLineEditing(po, id);
  const markAsSent = useMarkAsSent(lineEditing, t);
  const editAccess = usePurchaseOrderActionParams(
    po,
    setIsReceiveDialogOpen,
    setIsSendDialogOpen,
    quickAdd.itemInputRef,
  );

  const poUnbilledCount = usePurchaseOrderUnbilledCount(po);

  const loadState = purchaseOrderLoadState({
    isLoading,
    error,
    found: Boolean(po),
    t,
  });
  if (loadState || !po) return loadState;

  const handleMarkAsSent = () => void markAsSent.run(po.id);

  return (
    <div className="space-y-8">
      <PurchaseOrderHeader
        po={po}
        saveStatus={lineEditing.saveStatus}
        unbilledCount={poUnbilledCount}
        isMarkingSent={markAsSent.isPending}
        onMarkAsSent={handleMarkAsSent}
        onSend={editAccess.openSend}
        onCancel={editAccess.openCancel}
        onReceive={() => setIsReceiveDialogOpen(true)}
      />

      <PurchaseOrderCancelledNote po={po} />

      <OrderFilesCard po={po} beforeAction={lineEditing.flushPendingEdit} />

      <PartCancellationsCard purchaseOrderId={po.id} />

      <MissingCostNotice items={po.items} context="markSent" active={po.status === "DRAFT"} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <PurchaseOrderSummaryCards po={po} unbilledCount={poUnbilledCount} />

        <div className="max-lg:order-3 lg:col-span-2">
          <LineItemsCard
            po={po}
            quickAdd={quickAdd}
            mergeFeedback={mergeFeedback}
            lineEditing={lineEditing}
            editAccess={editAccess}
            lineActions={editAccess.replacement.lineActions}
          />
        </div>
        <div className="max-lg:order-5 lg:col-span-3">
          <PickupLabels order={po} />
          <PurchaseOrderReceipts po={po} />
        </div>
      </div>

      <PurchaseOrderSendDialog
        open={isSendDialogOpen}
        onOpenChange={setIsSendDialogOpen}
        po={po}
        beforeSend={lineEditing.flushPendingEdit}
        onMarkOnly={handleMarkAsSent}
      />

      <PurchaseOrderCancelDialog
        open={editAccess.isCancelOpen}
        onOpenChange={editAccess.setCancelOpen}
        po={po}
      />

      <ReplacementDialog po={po} itemId={editAccess.replacement.itemId} onClose={editAccess.replacement.close} />

      <ReceiveGoodsDialog
        open={isReceiveDialogOpen}
        onOpenChange={setIsReceiveDialogOpen}
        po={po}
      />
    </div>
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
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t("purchaseOrders.detail.lineItems")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 p-3">
        <PurchaseOrderEditGate access={editAccess} />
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
      </CardContent>
    </Card>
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
  const [receiveTexts, setReceiveTexts] = useState<ReceiveTexts>({});
  const [decisions, setDecisions] = useState<
    Record<string, OverDeliveryDecision>
  >({});
  const navigate = useNavigate();
  const { locations, warehouses, needsWarehouse, warehouseId, setWarehouseId } =
    useReceiveWarehouse(open);
  const receiveDocument = useReceiveDocument();
  const targetWarehouse =
    warehouses.find((warehouse) => warehouse.id === warehouseId) ??
    (warehouses.length === 1 ? warehouses[0] : undefined);

  const handleQuantityChange = (itemId: string, text: string) => {
    setReceiveTexts((prev) => ({ ...prev, [itemId]: text }));
  };

  const delivered = readReceiveQuantities(po.items, receiveTexts);
  const complaints = useReceiveComplaints(po.items, delivered);
  // Complained units are booked apart, so the rest of the dialog works with the good units.
  const receiveQuantities = complaints.good;
  const prices = useReceivePrices(po.items);

  const { hasQuantity } = complaints;
  const undecided = hasUndecidedExcess(po.items, receiveQuantities, decisions);
  const receipt = useReceiveSubmit({
    open,
    input: JSON.stringify([receiveTexts, prices.texts, decisions, warehouseId, receiveDocument.payload, complaints.payload]),
    invalidReason: receiveBlockedReason(t, {
      needsWarehouse,
      warehouseId,
      invalid: complaints.invalid,
      invalidPrice: prices.invalid(delivered),
      hasQuantity,
      undecided,
    }),
    offlineHint: t("purchaseOrders.detail.receiveDialog.offlineQueued"),
    deliveryNoteNumber: receiveDocument.values.deliveryNoteNumber,
    submitLabel: t("actions.confirmReceipt"),
  });
  const hasExcess = po.items.some(
    (item) => overDeliveryExcess(item, receiveQuantities[item.id] ?? 0) > 0,
  );

  // Every close empties the dialog, so an unbooked input never reaches the next delivery.
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setReceiveTexts({});
      prices.reset();
      setDecisions({});
      receiveDocument.reset();
      complaints.reset();
    }
    onOpenChange(next);
  };

  const handleSubmit = () => {
    const itemsToReceive = Object.entries(receiveQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, quantity]) => {
        const item = po.items.find((i) => i.id === itemId);
        const decision =
          item && overDeliveryExcess(item, quantity) > 0
            ? decisions[itemId]
            : undefined;
        return {
          itemId,
          quantity,
          ...prices.priceFields(itemId),
          ...(decision ? { overDelivery: decision } : {}),
        };
      });

    receipt.submit(
      {
        orderId: po.id,
        items: itemsToReceive,
        ...complaints.pricedPayload(prices.priceFields),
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
        [receiveTexts, complaints.complaints, complaints.wrongParts],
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

      <ReceiveWarehouseSelect
        warehouses={warehouses}
        value={warehouseId}
        onChange={setWarehouseId}
      />

      <div className="flex justify-end pt-4">
        <ReceiveQuantityButton
          variant="secondary"
          onClick={() => setReceiveTexts(quantityTexts(allRemaining(po.items)))}
        >
          {t("purchaseOrders.detail.receiveDialog.receiveAll")}
        </ReceiveQuantityButton>
      </div>

      <div className="py-4">
        <ReceiveLines
          items={po.items}
          texts={receiveTexts}
          quantities={receiveQuantities}
          prices={prices.texts}
          onPrice={prices.setPrice}
          decisions={decisions}
          warehouseName={targetWarehouse?.name ?? null}
          needsWarehouse={needsWarehouse}
          onQuantity={handleQuantityChange}
          onDecision={(itemId, decision) =>
            setDecisions((prev) => ({ ...prev, [itemId]: decision }))
          }
          renderComplaint={(item) => (
            <ReceiveComplaintFields
              item={item}
              draft={complaints.complaints[item.id]}
              delivered={delivered}
              onChange={complaints.setComplaint}
            />
          )}
        />
      </div>

      <ReceiveWrongParts drafts={complaints.wrongParts} onChange={complaints.setWrongParts} />

      {hasExcess && !receipt.isRetry && (
        <OverDeliveryHint undecided={undecided} />
      )}

      <MissingCostNotice items={prices.priced()} context="receive" />

      <ReceiveDocumentFields
        values={receiveDocument.values}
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
