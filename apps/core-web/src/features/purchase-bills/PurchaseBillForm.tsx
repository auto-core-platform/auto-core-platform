import { useEffect } from 'react'
import { setLegalEntityChoice } from './legal-entity-choice'
import { PurchaseBillConflictNotice } from './components/PurchaseBillConflictNotice'
import { PurchaseBillForeignLines } from './components/PurchaseBillForeignLines'
import { PurchaseBillDocumentPanel } from './components/PurchaseBillDocumentPanel'
import { PurchaseBillStagedDocument } from './components/PurchaseBillStagedDocument'
import { PurchaseBillHeaderFields } from './components/PurchaseBillHeaderFields'
import { PurchaseBillLegalEntityAssign, PurchaseBillLegalEntityField } from './components/PurchaseBillLegalEntityField'
import { PurchaseBillLineItemEditor } from './components/PurchaseBillLineItemEditor'
import { PurchaseBillPageHeader } from './components/PurchaseBillPageHeader'
import { PurchaseBillReceiptPicker } from './components/PurchaseBillReceiptPicker'
import { PurchaseBillSimilarDialog } from './components/PurchaseBillSimilar'
import { PurchaseBillVehicleProposal } from './components/PurchaseBillVehicleProposal'
import { BillDocumentLeaveGuard, PurchaseBillLeaveGuard } from './components/PurchaseBillLeaveGuard'
import { hasFileLines, openAssignmentCount } from './e-invoice/line-assignment'
import { PurchaseBillEInvoiceCard } from './e-invoice/PurchaseBillEInvoiceCard'
import { PurchaseBillHoldSection } from './hold/PurchaseBillHoldSection'
import { usePurchaseBillAutoCreate } from './hooks/usePurchaseBillAutoCreate'
import { useInitialBillFocus } from './hooks/useBillKeyboardFlow'
import { usePurchaseBillForm } from './hooks/usePurchaseBillForm'
import type { PurchaseBillFormProps } from './hooks/usePurchaseBillForm'

export function PurchaseBillForm(props: PurchaseBillFormProps) {
  const form = usePurchaseBillForm(props)
  useInitialBillFocus(form.isEdit, form.vendorId)
  useEffect(() => () => setLegalEntityChoice(''), [])
  usePurchaseBillAutoCreate(form)

  return (
    <div className="space-y-6">
      {form.isEdit ? (
        <BillDocumentLeaveGuard waiting={form.documentFiles.length > 0 || form.documentBusy} />
      ) : (
        <PurchaseBillLeaveGuard form={form} />
      )}
      {form.conflict?.kind === 'stale' && <PurchaseBillConflictNotice conflict={form.conflict} onReload={props.onReload} />}
      {/* Nothing typed into an outdated form can be saved (AUT-3259). */}
      <div className="space-y-6 inert:opacity-50" inert={Boolean(form.conflict)}>
        <PurchaseBillPageHeader form={form} />
        {form.initialData && !form.conflict && <PurchaseBillHoldSection invoice={form.initialData} />}
        <PurchaseBillSimilarDialog match={form.similarBill.match} onAnswer={form.similarBill.answer} />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
          <div className="bg-card rounded-lg border p-6 space-y-6">
            <PurchaseBillHeaderFields form={form} />
            {form.initialData ? (
              <PurchaseBillLegalEntityAssign
                invoiceId={form.initialData.id}
                legalEntityId={form.initialData.legal_entity_id ?? null}
                locked={form.isEInvoice}
              />
            ) : (
              <PurchaseBillLegalEntityField />
            )}
            {/* Lines of an e-invoice get their order line one by one (AUT-4302). */}
            {!hasFileLines(form.lines) && <PurchaseBillReceiptPicker form={form} />}
            <PurchaseBillForeignLines form={form} />
            <PurchaseBillVehicleProposal form={form} />
            <PurchaseBillLineItemEditor form={form} />
          </div>
          <aside className="space-y-6 xl:sticky xl:top-4 xl:self-start">
            {form.initialData && (
              <PurchaseBillEInvoiceCard
                invoice={form.initialData}
                openLines={openAssignmentCount(form.lines)}
                ourTotal={form.totals?.grandTotal}
              />
            )}
            {form.initialData ? (
              <PurchaseBillDocumentPanel
                invoice={form.initialData}
                draft={{ pages: form.documentFiles, onPagesChange: form.setDocumentFiles, busy: form.documentBusy, onBusyChange: form.setDocumentBusy }}
              />
            ) : (
              <PurchaseBillStagedDocument pages={form.documentFiles} onChange={form.setDocumentFiles} onBusyChange={form.setDocumentBusy} />
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}
