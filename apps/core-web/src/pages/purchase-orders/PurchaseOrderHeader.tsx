import { useOrderFiles } from "@/api/order-files";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAccess } from "@/access/use-access";
import type { PurchaseOrder } from "@/api/types";
import { StatusBadge } from "@/components/status/StatusBadge";
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator";
import type { DocumentSaveStatus } from "@/hooks/useDebouncedAutoSave";
import { InfoHint } from "@/components/ui/info-hint";
import { DisabledReason } from "@/components/ui/disabled-reason";
import { usePurchaseOrderDelete } from "./usePurchaseOrderDelete";
import { PurchaseOrderMoreMenu } from "./PurchaseOrderMoreMenu";
import { WithoutOrderBadge } from "./WithoutOrderBadge";
import { usePurchaseOrderPdfView } from "./purchase-order-pdf-view";
import { PageHeader } from "@/components/layout/PageHeader";
import { RegistryActionButton, type RegistryActionButtonProps } from "@/features/actions/RegistryActionButton";
import {
  createPurchaseOrderDetailActions,
  setPurchaseOrderDetailMarkSent,
} from "@/features/actions/purchasing-vendor-actions";

const VENDOR_INACTIVE_REASON_ID = "po-vendor-inactive-reason";

/** The id of the reason line while a draft of an inactive vendor cannot be sent (AUT-2574), else undefined. */
function vendorInactiveReasonId(po: PurchaseOrder): string | undefined {
  return po.status === "DRAFT" && po.vendor?.is_active === false ? VENDOR_INACTIVE_REASON_ID : undefined;
}

/** Why sending is disabled: a draft of an inactive vendor (AUT-2574). */
function VendorInactiveReason({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  if (!vendorInactiveReasonId(po)) return null;
  return <DisabledReason id={VENDOR_INACTIVE_REASON_ID} reason={t("purchaseOrders.detail.vendorInactiveReason")} />;
}

/**
 * An open quantity field saves on blur, which moves these buttons (save indicator) before the click lands.
 * They do not take focus; "mark as sent" commits the field itself, "send" through the dialog taking focus.
 */
const keepFieldFocus = (event: React.MouseEvent) => event.preventDefault();

/** AUT-3294: the vendor still has the version from before a change or cancellation. */
function SupplierOutdatedHint({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation("finance");
  if (!po.supplier_change_pending) return null;
  return (
    <span className="text-sm font-medium text-warning" data-testid="po-supplier-outdated">
      {po.status === "CANCELLED"
        ? t("purchaseOrders.detail.supplierOutdated.cancelled")
        : t("purchaseOrders.detail.supplierOutdated.changed")}
    </span>
  );
}

/** AUT-3294: send a sent order again; the primary button while the vendor has an outdated version. */
function ResendButton<TRecord, TRunContext>({
  po,
  ...button
}: { po: PurchaseOrder } & Pick<
  RegistryActionButtonProps<TRecord, TRunContext>,
  "action" | "onMouseDown" | "record" | "runContext" | "access"
>) {
  return (
    <RegistryActionButton
      {...button}
      variant={po.supplier_change_pending ? "default" : "outline"}
      className="max-sm:min-h-11"
      showIcon={false}
    />
  );
}

/** Save indicator, status badge and the empty-draft hint. */
function DraftStatusCluster({ po, saveStatus }: { po: PurchaseOrder; saveStatus: DocumentSaveStatus }) {
  const { t } = useTranslation("finance");
  const isDraft = po.status === "DRAFT";
  return (
    <>
      {isDraft && <DocumentSaveIndicator status={saveStatus} />}
      <StatusBadge status={po.status} />
      <WithoutOrderBadge withoutOrder={po.without_order} />
      <SupplierOutdatedHint po={po} />
      {isDraft && po.items.length === 0 && (
        <InfoHint label={t("purchaseOrders.detail.noItemsHintLabel")} data-testid="po-no-items-hint">
          {t("purchaseOrders.detail.noItemsHint")}
        </InfoHint>
      )}
    </>
  );
}

export function PurchaseOrderHeader({
  po,
  saveStatus,
  unbilledCount,
  isMarkingSent,
  onMarkAsSent,
  onSend,
  onCancel,
  onReceive,
}: {
  po: PurchaseOrder;
  saveStatus: DocumentSaveStatus;
  unbilledCount: number;
  isMarkingSent: boolean;
  onMarkAsSent: () => void;
  onSend: () => void;
  onCancel: () => void;
  onReceive: () => void;
}) {
  const { t } = useTranslation("finance");
  const onViewPdf = usePurchaseOrderPdfView();
  const navigate = useNavigate();
  const onDelete = usePurchaseOrderDelete(po.id);
  const access = useAccess();
  const vendorInactiveDescribedBy = vendorInactiveReasonId(po);
  const actions = useMemo(() => createPurchaseOrderDetailActions(t, unbilledCount, po.status, po.supplier_change_pending),
    [t, unbilledCount, po.status, po.supplier_change_pending],);
  // AUT-4579: files per brand replace send and mark as sent.
  const perFile = useOrderFiles(po.id).data?.perFile === true;
  const record = useMemo(() => ({ ...po, unbilledCount, perFile }), [po, unbilledCount, perFile]);
  const runContext = useMemo(
    () => ({
      navigate,
      onMarkAsSent,
      onSend,
      onCancel,
      onReceive,
      onViewPdf,
      onQuickAdd: () => {},
      onEdit: () => {},
      onDeleteOrder: onDelete,
      onDeleteItem: () => {},
      onReplacePart: () => {},
      onUndoReplacement: () => {},
      // The receipts card owns these dialogs; the header shows no button for them.
      onReverseReceipt: () => {},
      onCorrectReceipt: () => {},
    }),
    [navigate, onMarkAsSent, onSend, onCancel, onReceive, onViewPdf, onDelete],
  );

  useEffect(() => {
    setPurchaseOrderDetailMarkSent({ orderId: po.id, run: onMarkAsSent });
    return () => setPurchaseOrderDetailMarkSent(null);
  }, [po.id, onMarkAsSent]);

  return (
    <PageHeader
      record
      title={po.order_number}
      description={t("shared.vendorLabel", { name: po.vendor?.name ?? "" })}
      actions={
        <div className="flex flex-col items-end gap-1">
          <div className="flex flex-wrap items-center justify-end gap-2">
          <DraftStatusCluster po={po} saveStatus={saveStatus} />

          <RegistryActionButton
            action={actions.send}
            onMouseDown={keepFieldFocus}
            record={record}
            runContext={runContext}
            access={access}
            variant="default"
            className="max-sm:min-h-11"
            showIcon={false}
            aria-describedby={vendorInactiveDescribedBy}
          />

          <ResendButton
            po={po}
            action={actions.resend}
            onMouseDown={keepFieldFocus}
            record={record}
            runContext={runContext}
            access={access}
          />

          <RegistryActionButton
            action={actions.markAsSent}
            onMouseDown={keepFieldFocus}
            record={record}
            runContext={runContext}
            access={access}
            variant="outline"
            className="max-sm:min-h-11"
            showIcon={false}
            loading={isMarkingSent}
            aria-busy={isMarkingSent}
            aria-describedby={vendorInactiveDescribedBy}
          />

          <RegistryActionButton
            action={actions.createBill}
            record={record}
            runContext={runContext}
            access={access}
            label={t("purchaseOrders.detail.createBill", { count: unbilledCount })}
            variant="outline"
            whenUnavailable="disable"
            className="max-sm:min-h-11"
          />

          <RegistryActionButton
            action={actions.receive}
            record={record}
            runContext={runContext}
            access={access}
            variant="default"
            className="max-sm:min-h-11"
            showIcon={false}
          />

          <RegistryActionButton
            action={actions.cancel}
            record={record}
            runContext={runContext}
            access={access}
            variant="outline"
            className="max-sm:min-h-11"
            showIcon={false}
            data-testid="po-cancel-order"
          />

          <PurchaseOrderMoreMenu actions={actions} record={record} runContext={runContext} access={access} />
          </div>
          <VendorInactiveReason po={po} />
        </div>
      }
    />
  );
}
