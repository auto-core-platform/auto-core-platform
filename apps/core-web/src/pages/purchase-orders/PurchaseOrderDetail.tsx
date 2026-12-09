import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useNavigate, useParams } from "react-router-dom";
import {
  usePurchaseOrder,
  useReceiveGoods,
  useMarkPOSent,
} from "@/api/purchase-orders";
import { useLocations } from "@/api/locations";
import { useUnbilledReceipts } from "@/api/usePurchaseInvoices";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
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
import { useActionParamDispatch } from "@/features/actions/use-action-dialog-param";
import { PurchaseOrderHeader } from "./PurchaseOrderHeader";
import { PurchaseOrderSendDialog } from "./PurchaseOrderSendDialog";
import { PurchaseOrderSummaryCards } from "./PurchaseOrderSummaryCards";
import { QuickAddBar } from "./PurchaseOrderQuickAdd";
import { PurchaseOrderEditGate } from "./PurchaseOrderEditGate";
import { usePurchaseOrderEditAccess, type PurchaseOrderEditAccess } from "./usePurchaseOrderEditAccess";
import { ReceiveQuantityInput, exceedsRemaining, openRemainder } from "./ReceiveQuantityInput";
import { ReceiveWarehouseSelect, warehousesOf } from "./ReceiveWarehouseSelect";
import { LineItemsTable } from "./PurchaseOrderLineItems";
import { usePurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";
import { useMergeFeedback, usePurchaseOrderQuickAdd } from "./usePurchaseOrderQuickAdd";
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'

function usePurchaseOrderActionParams(
  po: PurchaseOrder | undefined,
  setReceiveOpen: (open: boolean) => void,
  setSendOpen: (open: boolean) => void,
  itemInputRef: React.RefObject<HTMLInputElement | null>,
) {
  const poLoaded = Boolean(po);
  const editAccess = usePurchaseOrderEditAccess(po);
  const { canUnlock, setConfirmOpen } = editAccess;
  const dispatch = useCallback((actionId: string) => {
    if (actionId === ENTITY_ACTION_IDS.purchaseOrderReceive) {
      setReceiveOpen(true);
      return true;
    }
    if (actionId === ENTITY_ACTION_IDS.purchaseOrderSend) {
      if (!poLoaded) return false;
      setSendOpen(true);
      return true;
    }
    if (actionId === ENTITY_ACTION_IDS.purchaseOrderEdit) {
      if (!canUnlock) return false;
      setConfirmOpen(true);
      return true;
    }
    if (actionId !== ENTITY_ACTION_IDS.purchaseOrderQuickAdd) return false;
    // The search input mounts only after the order leaves the skeleton.
    if (!poLoaded || !itemInputRef.current) return false;
    itemInputRef.current.focus();
    return true;
  }, [canUnlock, itemInputRef, poLoaded, setConfirmOpen, setReceiveOpen, setSendOpen]);

  useActionParamDispatch(dispatch);
  const openSend = useCallback(() => setSendOpen(true), [setSendOpen]);
  return { ...editAccess, openSend };
}

function usePurchaseOrderUnbilledCount(po: PurchaseOrder | undefined) {
  const { data: unbilledItems = [] } = useUnbilledReceipts(po?.vendor_id);
  return unbilledItems.filter(
    (item) => item.purchaseOrderNumber === po?.order_number,
  ).length;
}

function purchaseOrderLoadState({
  isLoading,
  hasError,
  found,
  t,
}: {
  isLoading: boolean;
  hasError: boolean;
  found: boolean;
  t: TFunction<"finance">;
}) {
  if (isLoading) return <DetailSkeleton label={t("shared.loading")} />;
  if (!hasError && found) return null;
  const key = hasError ? "purchaseOrders.detail.loadError" : "purchaseOrders.detail.notFound";
  return (
    <Empty>
      <EmptyDescription>{t(key)}</EmptyDescription>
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
  const editAccess = usePurchaseOrderActionParams(po, setIsReceiveDialogOpen, setIsSendDialogOpen, quickAdd.itemInputRef);

  const poUnbilledCount = usePurchaseOrderUnbilledCount(po);

  const loadState = purchaseOrderLoadState({ isLoading, hasError: Boolean(error), found: Boolean(po), t });
  if (loadState || !po) return loadState;

  const handleMarkAsSent = () => markPurchaseOrderSent(po.id, lineEditing, markAsSent, t);

  return (
    <div className="space-y-8">
      <PurchaseOrderHeader
        po={po}
        saveStatus={lineEditing.saveStatus}
        unbilledCount={poUnbilledCount}
        isMarkingSent={markAsSent.isPending}
        onMarkAsSent={handleMarkAsSent}
        onSend={editAccess.openSend}
        onReceive={() => setIsReceiveDialogOpen(true)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <PurchaseOrderSummaryCards po={po} unbilledCount={poUnbilledCount} />

        <div className="lg:col-span-2">
          <LineItemsCard
            po={po}
            quickAdd={quickAdd}
            mergeFeedback={mergeFeedback}
            lineEditing={lineEditing}
            editAccess={editAccess}
          />
        </div>
      </div>

      <PurchaseOrderSendDialog
        open={isSendDialogOpen}
        onOpenChange={setIsSendDialogOpen}
        po={po}
        beforeSend={lineEditing.flushPendingEdit}
        onMarkOnly={handleMarkAsSent}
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
  const [receiveQuantities, setReceiveQuantities] = useState<
    Record<string, number>
  >({});
  const receiveGoods = useReceiveGoods();
  const navigate = useNavigate();
  const [warehouseId, setWarehouseId] = useState("");
  const locations = useLocations({ enabled: open });
  const warehouses = warehousesOf(locations.data);
  const needsWarehouse = warehouses.length > 1;

  const hasOverReceipt = po.items.some((item) =>
    exceedsRemaining(receiveQuantities[item.id], openRemainder(item)),
  );

  const handleQuantityChange = (itemId: string, qty: number) => {
    setReceiveQuantities((prev) => ({ ...prev, [itemId]: qty }));
  };

  const handleSubmit = () => {
    const itemsToReceive = Object.entries(receiveQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, quantity]) => ({ itemId, quantity }));

    if (itemsToReceive.length === 0) return;
    if (needsWarehouse && !warehouseId) return;
    if (hasOverReceipt) return;

    receiveGoods.mutate(
      {
        orderId: po.id,
        items: itemsToReceive,
        ...(needsWarehouse ? { warehouseRootId: warehouseId } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("purchaseOrders.detail.toast.received"), {
            action: {
              label: t("purchaseOrders.detail.toast.createBill"),
              onClick: () =>
                navigate(`/purchase-invoices/new?vendorId=${po.vendor_id}&poId=${po.id}`),
            },
          });
          onOpenChange(false);
          setReceiveQuantities({});
        },
        onError: (error) => {
          toast.error(getErrorMessage(error, t("purchaseOrders.detail.toast.receiveFailed")));
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("purchaseOrders.detail.receiveDialog.title", { orderNumber: po.order_number })}</DialogTitle>
        </DialogHeader>

        <ReceiveWarehouseSelect
          warehouses={warehouses}
          value={warehouseId}
          onChange={setWarehouseId}
        />

        <div className="py-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.item")}</TableHead>
                <TableHead className="text-right">{t("columns.remaining")}</TableHead>
                <TableHead className="w-[150px] text-right">
                  {t("purchaseOrders.detail.receiveDialog.receiveNow")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {po.items.map((item: PurchaseOrderItem) => {
                const remaining = openRemainder(item);
                if (remaining <= 0) return null;

                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="font-medium">{item.catalog_item?.sku}</div>
                      <div className="text-sm text-muted-foreground">
                        {item.catalog_item?.name}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">{remaining}</TableCell>
                    <TableCell>
                      <ReceiveQuantityInput
                        value={receiveQuantities[item.id]}
                        remaining={remaining}
                        onChange={(qty) => handleQuantityChange(item.id, qty)}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <DialogFooter>
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <SubmitButtonPending
            pending={receiveGoods.isPending}
            label={t("actions.confirmReceipt")}
            onClick={handleSubmit}
            disabled={locations.isLoading || (needsWarehouse && !warehouseId) || hasOverReceipt}
            className="max-sm:min-h-11"
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}