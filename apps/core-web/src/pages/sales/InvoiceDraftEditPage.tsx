import * as React from "react"
import { isLegacyOwner } from '@/access/legacy-roles'
import { useParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useAccess } from "@/access/use-access"

import { useInvoice, useUpdateInvoice } from "@/api/sales"
import { useSalesOrder } from "@/api/sales-orders"
import { InvoiceFinalizeDialog } from "@/components/sales/InvoiceFinalizeDialog"
import { InvoiceLineItemsTable } from "@/components/sales/InvoiceLineItemsTable"
import { InvoicePartSearchDialog } from "@/components/sales/InvoicePartSearchDialog"
import { DownPaymentsCard } from "@/components/down-payments/DownPaymentsCard"
import { useInvoiceEditor } from "@/hooks/useInvoiceEditor"
import { useDocumentTitle } from "@/hooks/useDocumentTitle"
import { ensureNamespaceLoaded } from "@/lib/i18n"
import { formatInvoiceNumber } from "@/lib/format/display"
import { isSalesOrderFinalizeBlocked } from "@/lib/sales-order-invoice-eligibility"
import { getInvoiceDraftView } from "./invoice-draft-view"
import { canEditInvoiceDraft, canIssueInvoice } from "@/features/actions/action-role-predicates"
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action"
import { useActionParamOpen, useActionDialogParam } from "@/features/actions/use-action-dialog-param"
import { useAuthSession } from "@/api/auth-session"
import { InvoiceDraftConflictGuard } from "./InvoiceDraftConflictGuard"
import { InvoiceDraftHeader } from "./InvoiceDraftHeader"
import { InvoiceEInvoiceCard } from "@/components/e-invoice/InvoiceEInvoiceCard"
import { InvoiceDraftParties } from "./InvoiceDraftParties"
import { InvoiceDraftStatus } from "./InvoiceDraftStatus"
import { InvoicePreviewDialog } from "./InvoicePreviewDialog"
import { useInvoiceDraftPreview } from "./useInvoiceDraftPreview"
import { InvoiceInternalNote, invoiceCustomerNote, invoiceInternalNote } from "./InvoiceInternalNote"
import { globalDiscountPayload, invoiceEditorLineToPayloadItem } from "./invoice-draft-item-payload"
import { useBeforeUnloadGuard } from "@/hooks/useBeforeUnloadGuard"
import { useInvoiceDraftAutosave } from "./useInvoiceDraftAutosave"
import { useRemoveInvoiceLineWithUndo } from "./useRemoveInvoiceLineWithUndo"
import { useInvoiceFinalize } from "./useInvoiceFinalize"
import { invoiceFinalizeBlockReason } from "./invoice-draft-finalize-block"
import { unusualInvoiceDates } from "@/lib/invoice-date-plausibility"
import { dueDatePayload } from "@/lib/invoice-due-date"
import { supplyDatePayload } from "./invoice-draft-supply-dates"
import { useInvoicePartSearch } from "./useInvoicePartSearch"
import { InvoiceDraftTotals } from "./InvoiceDraftTotals"
import { RecipientUidHint } from "@/components/sales/RecipientUidHint"
import { TaxCaseCard } from "@/components/tax-case/TaxCaseCard"
import type { Invoice } from "@/api/types"
import { isFreeInvoice } from "./free-invoice"
import { mayNeedTaxCase } from "@/components/tax-case/tax-case-state"

/** AUT-3338: the paid down payments of the order are deducted when the draft is issued. */
function DraftDownPayments({ invoice }: { invoice: Pick<Invoice, "sales_order" | "sales_order_id"> & { workshop_order_id?: string | null } }) {
  // A free invoice has no order that could carry down payments (AUT-3333).
  const source = invoice.sales_order_id && !isFreeInvoice(invoice)
    ? { salesOrderId: invoice.sales_order_id }
    : invoice.workshop_order_id
      ? { workshopOrderId: invoice.workshop_order_id }
      : null
  return source ? <DownPaymentsCard source={source} canRequest={false} /> : null
}

/** The draft from the route, its linked sales order and the editor state. */
function useInvoiceDraftRecord(invoiceId: string | undefined) {
  const { data: invoice, isLoading, error } = useInvoice(invoiceId ?? "")
  const linkedSalesOrderId = invoice?.sales_order_id ?? ""
  const { data: linkedSalesOrder, isLoading: isLoadingLinkedSalesOrder } =
    useSalesOrder(linkedSalesOrderId)
  const editor = useInvoiceEditor()
  const updateInvoiceMutation = useUpdateInvoice()
  return {
    invoice,
    isLoading,
    error,
    editor,
    updateInvoiceMutation,
    salesOrderStatus: linkedSalesOrder?.status,
    salesOrderNumber: linkedSalesOrder?.order_number,
    salesOrderBlocksFinalize:
      Boolean(invoice?.sales_order_id) &&
      isSalesOrderFinalizeBlocked(linkedSalesOrder?.status, isLoadingLinkedSalesOrder),
  }
}

type DraftEditor = Pick<ReturnType<typeof useInvoiceDraftRecord>["editor"], "customer" | "items" | "globalDiscount" | "supplyDate" | "supplyDateTo" | "dueDate" | "dueDateManual">

// CI's Contract Guard greps this file for the taxRate mapping, so the payload stays here.
function draftPayload(editor: DraftEditor, notes: string | undefined, internalNotes: string | undefined) {
  if (!editor.customer) return null
  return {
    customerId: editor.customer.id,
    items: editor.items.map((item) => ({
      ...invoiceEditorLineToPayloadItem(item),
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
  const { customer, items, globalDiscount, supplyDate, supplyDateTo, dueDate, dueDateManual } = editor
  const buildPayload = React.useCallback(
    () => draftPayload({ customer, items, globalDiscount, supplyDate, supplyDateTo, dueDate, dueDateManual }, draftNotesRef.current, internalNotesRef.current),
    [customer, items, globalDiscount, supplyDate, supplyDateTo, dueDate, dueDateManual],
  )
  return { draftNotesRef, buildPayload }
}

function useFinalizeParamOpen(state: Parameters<typeof canOpenInvoiceFinalize>[0], openDialog: () => void) {
  const finalizeParam = useActionDialogParam(ENTITY_ACTION_IDS.invoiceFinalize)
  useActionParamOpen(canOpenInvoiceFinalize(state) ? ENTITY_ACTION_IDS.invoiceFinalize : [], openDialog)
  return finalizeParam
}

/** The editor card; without edit permission it shows a notice and disables every control (AUT-2380). */
function DraftEditorFrame({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }) {
  const { t } = useTranslation("sales")
  return (
    <>
      {readOnly && (
        <p role="status" data-testid="invoice-draft-read-only" className="mb-4 text-sm text-muted-foreground">
          {t("invoices.draft.readOnlyNotice")}
        </p>
      )}
      <fieldset
        disabled={readOnly}
        className="@container max-w-5xl mx-auto min-w-0 bg-card shadow-sm border rounded-lg p-4 sm:p-8"
      >
        {children}
      </fieldset>
    </>
  )
}

export default function InvoiceDraftEditPage() {
  const { id: invoiceId } = useParams<{ id: string }>()
  return (
    <InvoiceDraftConflictGuard invoiceId={invoiceId ?? ""}>
      <InvoiceDraftEditor invoiceId={invoiceId} />
    </InvoiceDraftConflictGuard>
  )
}

function InvoiceDraftEditor({ invoiceId }: { invoiceId: string | undefined }) {
  const { t } = useTranslation("sales")
  const activeRole = useAuthSession().data?.activeRole
  React.useEffect(() => {
    void ensureNamespaceLoaded("sales")
  }, [])
  const record = useInvoiceDraftRecord(invoiceId)
  useDocumentTitle(record.invoice ? formatInvoiceNumber(record.invoice) : undefined)
  const { editor, updateInvoiceMutation } = record
  const access = useAccess()
  const readOnly = !canEditInvoiceDraft(access)
  const { draftNotesRef, buildPayload } = useInvoiceDraftPayload(editor, record.invoice)
  const { removeItemWithUndo, endUndos, hasPendingUndo } = useRemoveInvoiceLineWithUndo(editor)
  const autosave = useInvoiceDraftAutosave({
    invoiceId,
    invoice: record.invoice,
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
  })
  const refusePreview = React.useCallback(() => toast.error(t("invoices.draft.previewUnsaved")), [t])
  const preview = useInvoiceDraftPreview(invoiceId, autosave.saveNow, refusePreview)
  const partSearch = useInvoicePartSearch(
    editor.updateItem,
    editor.items,
    editor.allowedTaxRates[0],
    editor.customer?.id,
  )
  useBeforeUnloadGuard(hasPendingUndo)
  const draft = getInvoiceDraftView({
    invoiceId,
    invoice: record.invoice,
    isLoading: record.isLoading,
    error: record.error,
  })
  const finalizeParam = useFinalizeParamOpen({
    isEditable: draft.view === "editable",
    isValid: autosave.isValid,
    salesOrderBlocksFinalize: record.salesOrderBlocksFinalize,
    isFinalizeBusy: finalize.isFinalizeBusy,
    canOpenDetail: canIssueInvoice(access),
  }, finalize.openDialog)
  if (draft.view !== "editable") {
    return <InvoiceDraftStatus view={draft.view} invoice={draft.invoice} error={record.error} />
  }

  return (
    <>
      <InvoiceDraftHeader
        invoice={draft.invoice}
        salesOrderNumber={record.salesOrderNumber}
        access={access}
        saveStatus={autosave.saveStatus}
        salesOrderStatus={record.salesOrderStatus}
        salesOrderBlocksFinalize={record.salesOrderBlocksFinalize}
        isValid={autosave.isValid}
        blockReason={invoiceFinalizeBlockReason({ ...editor, hasInvalidDate: autosave.invalidDates.hasInvalid }, t)}
        isFinalizeBusy={finalize.isFinalizeBusy}
        onFinalize={() => finalizeParam.onOpenChange(true)}
        onPreview={() => void preview.openPreview()}
        isPreviewBusy={preview.saving}
        onBeforeDiscard={autosave.clearPendingSave}
      />

      <DraftEditorFrame readOnly={readOnly}>
        <InvoiceDraftParties editor={editor} dates={autosave.invalidDates} orderedBy={draft.invoice.sales_order?.customer} />

        <RecipientUidHint invoice={draft.invoice} customer={editor.customer} totals={editor.totals} />

        <TaxCaseCard
          target={{ kind: "invoice", id: draft.invoice.id }}
          version={draft.invoice.updatedAt}
          disabled={readOnly}
          relevant={mayNeedTaxCase(draft.invoice.customer, draft.invoice.tax_case)}
        />

        <InvoiceEInvoiceCard invoiceId={draft.invoice.id} customerId={editor.customer?.id} />

        <DraftDownPayments invoice={draft.invoice} />

        <InvoiceLineItemsTable
          items={editor.items}
          allowedTaxRates={editor.allowedTaxRates}
          onUpdateItem={editor.updateItem}
          onRemoveItem={removeItemWithUndo}
          onOpenPartSearch={partSearch.openPartSearch}
          onAddItem={editor.addItem}
          readOnly={readOnly}
        />

        <InvoiceInternalNote
          kind="customer"
          invoiceId={draft.invoice.id}
          note={invoiceCustomerNote(draft.invoice)}
          buildPayload={buildPayload}
          draftNotesRef={draftNotesRef}
          coverUnsaved={autosave.coverUnsaved}
        />

        <InvoiceInternalNote
          invoiceId={draft.invoice.id}
          note={invoiceInternalNote(draft.invoice)}
          buildPayload={buildPayload}
          coverUnsaved={autosave.coverUnsaved}
        />

        <InvoiceDraftTotals
          invoice={draft.invoice}
          totals={editor.totals}
          globalDiscount={editor.globalDiscount}
          discountBase={editor.discountBase}
          onGlobalDiscountChange={editor.setGlobalDiscount}
        />
      </DraftEditorFrame>

      <InvoicePreviewDialog {...preview.dialogProps} />

      <InvoiceFinalizeDialog
        open={finalize.open}
        onOpenChange={finalize.handleOpenChange}
        isFinalizing={finalize.isFinalizing}
        errorMessage={finalize.errorMessage}
        errorSettingsPath={finalize.errorSettingsPath}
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
      />

      <InvoicePartSearchDialog
        open={partSearch.partSearchOpen}
        onOpenChange={partSearch.setPartSearchOpen}
        search={partSearch.inventorySearch}
        onSearchChange={partSearch.setInventorySearch}
        items={partSearch.inventoryItems}
        onSelect={partSearch.handleSelectPart}
      />
    </>
  )
}
