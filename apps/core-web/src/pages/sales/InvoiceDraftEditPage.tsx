import * as React from "react"
import { isLegacyOwner } from '@/access/legacy-roles'
import { useParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useAccess } from "@/access/use-access"

import { useInvoice, useUpdateInvoice } from "@/api/sales"
import { useSalesOrder } from "@/api/sales-orders"
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator"
import { RecordPage } from "@/components/page/RecordPage"
import { RecordState } from "@/components/page/RecordState"
import { StatusBadge } from "@/components/status/StatusBadge"
import { InvoiceFinalizeDialog } from "@/components/sales/InvoiceFinalizeDialog"
import { InvoicePartSearchDialog } from "@/components/sales/InvoicePartSearchDialog"
import { useInvoiceEditor } from "@/hooks/useInvoiceEditor"
import { useDocumentTitle } from "@/hooks/useDocumentTitle"
import { usePageBreadcrumbs } from "@/hooks/usePageBreadcrumbs"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import { ensureNamespaceLoaded } from "@/lib/i18n"
import { formatInvoiceNumber } from "@/lib/format/display"
import { isSalesOrderFinalizeBlocked } from "@/lib/sales-order-invoice-eligibility"
import { invoiceDraftView } from "./invoice-draft-view"
import { canEditInvoiceDraft, canIssueInvoice } from "@/features/actions/action-role-predicates"
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action"
import { useStableRun } from "@/features/actions/use-stable-run"
import { useActionParamOpen, useActionDialogParam } from "@/features/actions/use-action-dialog-param"
import { useAuthSession } from "@/api/auth-session"
import { InvoiceDraftConflictGuard } from "./InvoiceDraftConflictGuard"
import { InvoiceDraftContext, useInvoiceDraft } from "./invoice-draft-context"
import { InvoiceDraftFacts } from "./InvoiceDraftFacts"
import { InvoiceDraftLines } from "./InvoiceDraftLines"
import { InvoiceDraftElsewhere } from "./InvoiceDraftElsewhere"
import { InvoiceDraftCustomerNote, InvoiceDraftSide } from "./InvoiceDraftSide"
import { useInvoiceDraftSteps, type InvoiceDraftStepState } from "./use-invoice-draft-steps"
import { InvoicePreviewDialog } from "./InvoicePreviewDialog"
import { useInvoiceDraftPreview } from "./useInvoiceDraftPreview"
import { invoiceInternalNote } from "./InvoiceInternalNote"
import { globalDiscountPayload, draftPayloadItem } from "./invoice-draft-item-payload"
import { useBeforeUnloadGuard } from "@/hooks/useBeforeUnloadGuard"
import { useInvoiceDraftAutosave } from "./useInvoiceDraftAutosave"
import { useRemoveInvoiceLineWithUndo } from "./useRemoveInvoiceLineWithUndo"
import { useInvoiceFinalize } from "./useInvoiceFinalize"
import { invoiceFinalizeBlockReason } from "./invoice-draft-finalize-block"
import { unusualInvoiceDates } from "@/lib/invoice-date-plausibility"
import { dueDatePayload } from "@/lib/invoice-due-date"
import { supplyDatePayload } from "./invoice-draft-supply-dates"
import { useInvoicePartSearch } from "./useInvoicePartSearch"
import type { Invoice } from "@/api/types"
import { isFreeInvoice } from "./free-invoice"
import { isDraftOrderNumberMissing } from "./InvoiceDraftOrderNumber"

/** The draft with its linked sales order and the editor state. */
function useInvoiceDraftRecord(invoice: Invoice) {
  const { data: order, isLoading } = useSalesOrder(invoice.sales_order_id ?? "")
  const blocked = Boolean(invoice.sales_order_id) && isSalesOrderFinalizeBlocked(order?.status, isLoading)
  return {
    editor: useInvoiceEditor(),
    updateInvoiceMutation: useUpdateInvoice(),
    orderNumber: order?.order_number,
    /** The order is billed already, or not known yet. */
    order: { blocked, loading: isLoading },
  }
}

type DraftEditor = Pick<ReturnType<typeof useInvoiceDraftRecord>["editor"], "customer" | "items" | "linkedLines" | "globalDiscount" | "supplyDate" | "supplyDateTo" | "dueDate" | "dueDateManual">

// CI's Contract Guard greps this file for the taxRate mapping, so the payload stays here.
function draftPayload(editor: DraftEditor, notes: string | undefined, internalNotes: string | undefined) {
  if (!editor.customer) return null
  return {
    customerId: editor.customer.id,
    items: editor.items.map((item) => ({
      ...draftPayloadItem(item),
      taxRate: item.tax_rate,
    })),
    ...globalDiscountPayload(editor.globalDiscount),
    ...supplyDatePayload(editor.supplyDate, editor.supplyDateTo),
    ...dueDatePayload(editor.dueDateManual, editor.dueDate),
    notes,
    ...(internalNotes ? { internalNotes } : {}),
  }
}

/** The finalize dialog may be opened by URL param only for a valid, unblocked editable draft. */
function canOpenInvoiceFinalize(state: {
  isEditable: boolean
  isValid: boolean
  salesOrderBlocksFinalize: boolean
  isFinalizeBusy: boolean
  canOpenDetail: boolean
}): boolean {
  return state.isEditable && state.isValid && !state.salesOrderBlocksFinalize && !state.isFinalizeBusy && state.canOpenDetail
}

/** Notes refs plus the memoized payload builder. */
function useInvoiceDraftPayload(editor: DraftEditor, invoice: Parameters<typeof invoiceInternalNote>[0]) {
  const draftNotesRef = React.useRef<string | undefined>(undefined)
  const internalNotesRef = React.useRef<string | undefined>(undefined)
  React.useEffect(() => {
    internalNotesRef.current = invoiceInternalNote(invoice)
  })
  // CI's Contract Guard greps this file for the taxRate mapping, so the payload stays here.
  const { customer, items, linkedLines, globalDiscount, supplyDate, supplyDateTo, dueDate, dueDateManual } = editor
  const buildPayload = React.useCallback(
    () => draftPayload({ customer, items, linkedLines, globalDiscount, supplyDate, supplyDateTo, dueDate, dueDateManual }, draftNotesRef.current, internalNotesRef.current),
    [customer, items, linkedLines, globalDiscount, supplyDate, supplyDateTo, dueDate, dueDateManual],
  )
  return { draftNotesRef, buildPayload }
}

function useFinalizeParamOpen(canOpen: boolean, openDialog: () => void) {
  const finalizeParam = useActionDialogParam(ENTITY_ACTION_IDS.invoiceFinalize)
  useActionParamOpen(canOpen ? ENTITY_ACTION_IDS.invoiceFinalize : [], openDialog)
  return finalizeParam
}

function DraftSaveState() {
  return <DocumentSaveIndicator status={useInvoiceDraft().autosave.saveStatus} />
}

type FrameProps = InvoiceDraftStepState & { invoice: Invoice; orderNumber: string | undefined; readOnly: boolean }

/** The page around the editor. It draws again when a step changes, not with every key press: what is typed reaches its parts by context. */
const DraftFrame = React.memo(function DraftFrame({ invoice, orderNumber, readOnly, ...steps }: FrameProps) {
  const { t } = useTranslation("sales")
  const actions = useInvoiceDraftSteps(invoice, steps)
  return (
    <RecordPage
      back={useBack(invoice)}
      title={formatInvoiceNumber(invoice)}
      status={<StatusBadge status="DRAFT" />}
      saveState={<DraftSaveState />}
      actions={actions}
      factsBar={<InvoiceDraftFacts orderNumber={orderNumber} />}
      notices={readOnly ? [{ id: "read-only", tone: "info", content: <p role="status" data-testid="invoice-draft-read-only">{t("invoices.draft.readOnlyNotice")}</p> }] : []}
      totals="live"
      sideLabel={t("invoices.draft.sideLabel")}
      side={<InvoiceDraftSide />}
    >
      <InvoiceDraftLines />
      <InvoiceDraftCustomerNote />
    </RecordPage>
  )
})

/** Back to the order the draft came from; a free invoice has none. */
function useBack(invoice?: Invoice) {
  const { t } = useTranslation("sales")
  if (!invoice?.sales_order_id || isFreeInvoice(invoice)) return { to: APP_ROUTE_PATHS.salesInvoices, label: t("invoices.draft.backToListAria") }
  return { to: APP_ROUTE_PATHS.salesOrderDetail.replace(":id", invoice.sales_order_id), label: t("invoices.draft.backToOrderAria") }
}

export default function InvoiceDraftEditPage() {
  const { id = "" } = useParams<{ id: string }>()
  React.useEffect(() => {
    void ensureNamespaceLoaded("sales")
  }, [])
  return (
    <InvoiceDraftConflictGuard invoiceId={id}>
      <InvoiceDraftRecord id={id} />
    </InvoiceDraftConflictGuard>
  )
}

/** Reads the draft inside the guard: after "reload" it is mounted again and only then asks the server again. */
function InvoiceDraftRecord({ id }: { id: string }) {
  const { t } = useTranslation("sales")
  const query = useInvoice(id)
  const number = query.data ? formatInvoiceNumber(query.data) : undefined
  useDocumentTitle(number)
  usePageBreadcrumbs({ listPath: APP_ROUTE_PATHS.salesInvoices, currentLabel: number ?? t("shared.breadcrumbInvoice") })
  return (
    <RecordState query={query} back={useBack()} notFound={t("invoices.draft.notFound")} failedTitle={t("invoices.draft.loadFailed")}>
      {(invoice) => <InvoiceDraftEditor key={invoice.id} invoice={invoice} />}
    </RecordState>
  )
}

function InvoiceDraftEditor({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation("sales")
  const invoiceId = invoice.id
  const activeRole = useAuthSession().data?.activeRole
  const { editor, updateInvoiceMutation, orderNumber, order } = useInvoiceDraftRecord(invoice)
  const access = useAccess()
  const readOnly = !canEditInvoiceDraft(access)
  const { draftNotesRef, buildPayload } = useInvoiceDraftPayload(editor, invoice)
  const { removeItemWithUndo, endUndos, hasPendingUndo } = useRemoveInvoiceLineWithUndo(editor)
  const autosave = useInvoiceDraftAutosave({
    invoiceId,
    invoice,
    editor,
    updateInvoiceMutation,
    buildPayload,
    draftNotesRef,
    paused: hasPendingUndo,
    endPause: endUndos,
    readOnly,
  })
  const unusualDates = unusualInvoiceDates(editor)
  const finalize = useInvoiceFinalize({
    confirmUnusualDates: unusualDates.length > 0,
    invoiceId,
    customer: editor.customer,
    autosave,
    buildPayload,
    updateInvoiceMutation,
    orderNumberMissing: isDraftOrderNumberMissing(invoice, editor.customer),
  })
  const refusePreview = React.useCallback(() => toast.error(t("invoices.draft.previewUnsaved")), [t])
  const preview = useInvoiceDraftPreview(invoiceId, autosave.saveNow, refusePreview)
  const partSearch = useInvoicePartSearch(editor.updateItem, editor.items, editor.allowedTaxRates[0], editor.customer?.id)
  useBeforeUnloadGuard(hasPendingUndo)
  const isEditable = invoiceDraftView(invoice) === "editable"
  const mayIssueNow = canOpenInvoiceFinalize({
    isEditable,
    isValid: autosave.isValid,
    salesOrderBlocksFinalize: order.blocked,
    isFinalizeBusy: finalize.isFinalizeBusy,
    canOpenDetail: canIssueInvoice(access),
  })
  const finalizeParam = useFinalizeParamOpen(mayIssueNow, finalize.openDialog)
  const onIssue = useStableRun(() => {
    if (mayIssueNow) finalizeParam.onOpenChange(true)
  })
  const onPreview = useStableRun(() => void preview.openPreview())
  const onBeforeDiscard = useStableRun(autosave.clearPendingSave)
  if (!isEditable) return <InvoiceDraftElsewhere invoice={invoice} back={{ to: APP_ROUTE_PATHS.salesInvoices, label: t("invoices.draft.backToListAria") }} />

  const contentReason = invoiceFinalizeBlockReason({ ...editor, hasInvalidDate: autosave.invalidDates.hasInvalid }, t)
  const orderReason = order.blocked && !order.loading ? t("finalize.salesOrderBlocked") : null
  return (
    <InvoiceDraftContext
      value={{ invoice, editor, autosave, readOnly, buildPayload, draftNotesRef, onRemoveLine: removeItemWithUndo, onOpenPartSearch: partSearch.openPartSearch }}
    >
      <DraftFrame
        invoice={invoice}
        orderNumber={orderNumber}
        readOnly={readOnly}
        reason={orderReason ?? contentReason}
        unknown={order.loading}
        isIssuing={finalize.isFinalizeBusy}
        isPreviewBusy={preview.saving}
        onIssue={onIssue}
        onPreview={onPreview}
        onBeforeDiscard={onBeforeDiscard}
      />

      <InvoicePreviewDialog {...preview.dialogProps} />

      <InvoiceFinalizeDialog
        open={finalize.open}
        onOpenChange={finalize.handleOpenChange}
        isFinalizing={finalize.isFinalizing}
        errorMessage={finalize.errorMessage}
        errorSettingsPath={finalize.errorSettingsPath}
        taxCaseAccountPath={finalize.taxCaseAccountPath}
        customerFixPath={finalize.customerFixPath}
        onConfirm={finalize.confirm}
        unbilledLines={finalize.unbilledLines}
        unusualDates={unusualDates}
        customerBlockLevel={editor.customer?.block_level}
        customerBlockReason={editor.customer?.block_reason}
        isOwner={isLegacyOwner(activeRole)}
        overrideEnabled={finalize.overrideEnabled}
        onOverrideEnabledChange={finalize.setOverrideEnabled}
        overrideReason={finalize.overrideReason}
        onOverrideReasonChange={finalize.setOverrideReason}
        notice={finalize.orderNumber.notice}
        blockedReason={finalize.orderNumber.blockedReason}
      />

      <InvoicePartSearchDialog
        open={partSearch.partSearchOpen}
        onOpenChange={partSearch.setPartSearchOpen}
        search={partSearch.inventorySearch}
        onSearchChange={partSearch.setInventorySearch}
        items={partSearch.inventoryItems}
        onSelect={partSearch.handleSelectPart}
      />
    </InvoiceDraftContext>
  )
}
