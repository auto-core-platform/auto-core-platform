import { Fragment, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  usePurchaseOrder,
  useReceiveGoods,
  useMarkPOSent,
} from "@/api/purchase-orders";
import { useUnbilledReceipts } from "@/api/usePurchaseInvoices";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import { ensureNamespaceLoaded } from "@/lib/i18n";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { isSentPurchaseOrder } from "@/features/actions/purchasing-vendor-actions";
import { useActionParamDispatch } from "@/features/actions/use-action-dialog-param";
import {
  allRemaining,
  hasReceiveQuantity,
  lineQuantityName,
  type ReceiveQuantities,
} from "./receive-quantities";
import { ListChecksIcon } from "lucide-react";
import { ReceiveQuantityButton } from "./ReceiveQuantityButton";
import { PurchaseOrderHeader } from "./PurchaseOrderHeader";
import { MissingCostNotice } from "./MissingCostNotice";
import { PurchaseOrderSendDialog } from "./PurchaseOrderSendDialog";
import { PurchaseOrderSummaryCards } from "./PurchaseOrderSummaryCards";
import { QuickAddBar } from "./PurchaseOrderQuickAdd";
import { PurchaseOrderEditGate } from "./PurchaseOrderEditGate";
import {
  usePurchaseOrderEditAccess,
  type PurchaseOrderEditAccess,
} from "./usePurchaseOrderEditAccess";
import { ReceiveQuantityInput, openRemainder } from "./ReceiveQuantityInput";
import {
  OverDeliveryChoice,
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
import { LineItemsTable } from "./PurchaseOrderLineItems";
import { JobReservationLink, ReceiveTarget } from "./JobReservationLink";
import { usePurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";
import {
  useMergeFeedback,
  usePurchaseOrderQuickAdd,
} from "./usePurchaseOrderQuickAdd";
import { DetailSkeleton } from "@/components/ui/skeleton-presets";
import { formatDate } from "@/lib/format";
import { PurchaseOrderCancelDialog } from "./PurchaseOrderCancelDialog";
import { Empty, EmptyDescription } from "@/components/ui/empty";

function receiveBlockedReason(
  t: TFunction<"finance">,
  state: {
    needsWarehouse: boolean;
    warehouseId: string;
    hasQuantity: boolean;
    undecided: boolean;
  },
) {
  if (state.needsWarehouse && !state.warehouseId)
    return t("purchaseOrders.detail.receiveDialog.warehouseRequired");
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
      return handlers[actionId]?.() ?? false;
    },
    [
      canUnlock,
      itemInputRef,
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
  return { ...editAccess, openSend, openCancel, isCancelOpen, setCancelOpen };
}

function usePurchaseOrderUnbilledCount(po: PurchaseOrder | undefined) {
  const { data: unbilledItems = [] } = useUnbilledReceipts(po?.vendor_id);
  return unbilledItems.filter(
    (item) => item.purchaseOrderNumber === po?.order_number,
  ).length;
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
  if (pendingSave) await pendingSave;
  toast.promise(markAsSent.mutateAsync(orderId), {
    loading: t("purchaseOrders.detail.toast.markingSent"),
    success: t("purchaseOrders.detail.toast.markedSent"),
    error: t("purchaseOrders.detail.toast.markSentFailed"),
  });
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
  const markAsSent = useMarkPOSent();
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

  const handleMarkAsSent = () =>
    markPurchaseOrderSent(po.id, lineEditing, markAsSent, t);

  return (
    <div className="space-y-8" data-tour="po-detail">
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
          />
        </div>
        <div className="max-lg:order-5 lg:col-span-3">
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
}: {
  po: PurchaseOrder;
  quickAdd: ReturnType<typeof usePurchaseOrderQuickAdd>;
  mergeFeedback: ReturnType<typeof useMergeFeedback>;
  lineEditing: ReturnType<typeof usePurchaseOrderLineEditing>;
  editAccess: PurchaseOrderEditAccess;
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
        <LineItemsTable
          po={po}
          highlightedRowId={mergeFeedback.highlightedRowId}
          poppedQtyRowId={mergeFeedback.poppedQtyRowId}
          editing={lineEditing}
          editable={editAccess.editable}
        />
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
  const [receiveQuantities, setReceiveQuantities] = useState<ReceiveQuantities>(
    {},
  );
  const [decisions, setDecisions] = useState<
    Record<string, OverDeliveryDecision>
  >({});
  const receiveGoods = useReceiveGoods();
  const navigate = useNavigate();
  const { locations, warehouses, needsWarehouse, warehouseId, setWarehouseId } =
    useReceiveWarehouse(open);
  const receiveDocument = useReceiveDocument();

  const handleQuantityChange = (itemId: string, qty: number) => {
    setReceiveQuantities((prev) => ({ ...prev, [itemId]: qty }));
  };

  const hasQuantity = hasReceiveQuantity(receiveQuantities);
  const undecided = hasUndecidedExcess(po.items, receiveQuantities, decisions);
  const blockedReason = receiveBlockedReason(t, {
    needsWarehouse,
    warehouseId,
    hasQuantity,
    undecided,
  });
  const hasExcess = po.items.some(
    (item) => overDeliveryExcess(item, receiveQuantities[item.id] ?? 0) > 0,
  );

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
          ...(decision ? { overDelivery: decision } : {}),
        };
      });

    if (itemsToReceive.length === 0 || undecided) return;
    if (needsWarehouse && !warehouseId) return;

    receiveGoods.mutate(
      {
        orderId: po.id,
        items: itemsToReceive,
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
          onOpenChange(false);
          setReceiveQuantities({});
          receiveDocument.reset();
          setDecisions({});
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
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
            onClick={() => setReceiveQuantities(allRemaining(po.items))}
          >
            {t("purchaseOrders.detail.receiveDialog.receiveAll")}
          </ReceiveQuantityButton>
        </div>

        <div className="py-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.item")}</TableHead>
                <TableHead className="text-right">
                  {t("columns.remaining")}
                </TableHead>
                <TableHead className="w-[150px] text-right">
                  {t("purchaseOrders.detail.receiveDialog.receiveNow")}
                </TableHead>
                <TableHead className="w-12 sm:w-[140px]">
                  <span className="max-sm:sr-only">
                    {t("purchaseOrders.detail.receiveDialog.takeRest")}
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {po.items.map((item: PurchaseOrderItem) => {
                const remaining = openRemainder(item);
                if (remaining <= 0) return null;

                const excess = overDeliveryExcess(
                  item,
                  receiveQuantities[item.id] ?? 0,
                );

                return (
                  <Fragment key={item.id}>
                    <TableRow>
                      <TableCell>
                        <div className="font-medium">
                          {item.catalog_item?.sku}
                        </div>
                        <div className="text-sm text-muted-foreground">
                          {item.catalog_item?.name}
                        </div>
                        {item.job_reservation ? (
                          <JobReservationLink job={item.job_reservation} />
                        ) : null}
                        <ReceiveTarget item={item} />
                      </TableCell>
                      <TableCell className="text-right">{remaining}</TableCell>
                      <TableCell>
                        <ReceiveQuantityInput
                          label={t("purchaseOrders.detail.receiveDialog.quantityLabel", {
                            item: lineQuantityName(item, t("shared.unknownItem")),
                          })}
                          value={receiveQuantities[item.id]}
                          onChange={(qty) => handleQuantityChange(item.id, qty)}
                        />
                      </TableCell>
                      <TableCell>
                        <ReceiveQuantityButton
                          variant="outline"
                          onClick={() =>
                            handleQuantityChange(item.id, remaining)
                          }
                        >
                          <ListChecksIcon
                            aria-hidden="true"
                            className="size-4"
                          />
                          <span className="sr-only">
                            {t("purchaseOrders.detail.receiveDialog.takeRest")}
                          </span>
                        </ReceiveQuantityButton>
                      </TableCell>
                    </TableRow>
                    {excess > 0 && (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <OverDeliveryChoice
                            itemId={item.id}
                            excess={excess}
                            value={decisions[item.id]}
                            onChange={(itemId, decision) =>
                              setDecisions((prev) => ({
                                ...prev,
                                [itemId]: decision,
                              }))
                            }
                          />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {hasExcess && <OverDeliveryHint undecided={undecided} />}

        <MissingCostNotice items={po.items} context="receive" />

        <ReceiveDocumentFields
          values={receiveDocument.values}
          onChange={receiveDocument.setValues}
        />

        <DialogFooter>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => onOpenChange(false)}
          >
            {t("actions.cancel")}
          </Button>
          <div className="grid gap-1 sm:justify-items-end">
            <SubmitButtonPending
              pending={receiveGoods.isPending}
              label={t("actions.confirmReceipt")}
              onClick={handleSubmit}
              disabled={
                locations.isLoading ||
                (needsWarehouse && !warehouseId) ||
                !hasQuantity ||
                undecided
              }
              describedBy={disabledReasonDescribedBy(
                "receive-confirm-reason",
                blockedReason,
              )}
              className="min-h-11"
            />
            <DisabledReason
              id="receive-confirm-reason"
              reason={blockedReason}
            />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
