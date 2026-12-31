import * as React from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { useInvoice } from '@/api/sales'
import type { Invoice } from '@/api/types'
import { formatInvoiceCustomerName } from '@/api/invoice-list'
import { useCreditNote, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { EInvoiceDocumentCard } from '@/components/e-invoice/EInvoiceDocumentCard'
import { CustomerCreditLine, parseCustomerCredit } from '@/components/finance/CustomerCreditNotice'
import { PageCard } from '@/components/page/PageCard'
import { RecordPage } from '@/components/page/RecordPage'
import { RecordState } from '@/components/page/RecordState'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canManageCreditNotes } from '@/lib/credit-note-quantity'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { creditNoteDisplayTitle } from './credit-note-title'
import { creditNoteStatusLabel } from './credit-note-status-label'
import { CreditNoteDetailsCard } from './CreditNoteDetailsCard'
import { CreditNoteLines, FinalizeDialog } from './credit-note-detail-sections'
import { isShortReason, useCreditNoteFacts, useCreditNoteTotals } from './use-credit-note-facts'
import { useCreditNoteReleasedDeliveries } from './use-credit-note-released-deliveries'
import { useCreditNoteReversal } from './use-credit-note-reversal'
import { hasPdfFailed, isIssued, useCreditNoteDraftSteps, useCreditNotePrintStep } from './use-credit-note-steps'
import { useCreditNoteStockReturn, type StockReturnTurn } from './use-credit-note-stock-return'
import { useCreditNoteVehicleReturn } from './use-credit-note-vehicle-return'
import { useCreditNoteAccess, useCreditNoteActions } from './useCreditNoteActions'
import { useCreditNoteDraft } from './useCreditNoteDraft'

/** Name in the browser tab and in Cmd+K: the credit number, or a draft name from invoice and customer. */
function useCreditNoteName(creditNote: CreditNoteResponseDto | undefined, invoice: Invoice | undefined) {
  const { t } = useTranslation('finance')
  if (!creditNote) return undefined
  return creditNoteDisplayTitle(t, {
    creditNumber: creditNote.creditNumber,
    invoiceNumber: invoice?.invoice_number ?? creditNote.originalInvoiceNumber,
    customerName: invoice?.customer ? formatInvoiceCustomerName(invoice) : creditNote.customerName,
    status: creditNote.status,
  })
}

/** Members who can create the PDF try again; the others read the reason at the button. */
function usePdfFailedNotice(creditNote: CreditNoteResponseDto, access: Access): DocumentNotice | null {
  const { t } = useTranslation('finance')
  if (!isIssued(creditNote) || !hasPdfFailed(creditNote) || !canManageCreditNotes(access)) return null
  return { id: 'pdf-failed', tone: 'danger', content: <span role="alert">{t('creditNotes.detail.pdfFailedHint')}</span> }
}

function customerCreditNotice(invoice: Invoice | undefined): DocumentNotice | null {
  const amount = invoice?.customer_credit_amount
  if (parseCustomerCredit(amount) <= 0) return null
  return { id: 'customer-credit', tone: 'info', content: <CustomerCreditLine amount={amount} /> }
}

type InvoiceQuery = Pick<ReturnType<typeof useInvoice>, 'data' | 'isLoading'>

function stockTurn({ actions, isLoading }: ReturnType<typeof useCreditNoteVehicleReturn>): StockReturnTurn {
  if (isLoading) return 'unknown'
  return actions.length === 0 ? 'next' : 'later'
}

/**
 * Everything that can still happen to the note. The vehicle comes back first, then the parts; printing is next once
 * nothing is left. Until that is known no step is the main one, so the button does not change under the pointer.
 */
function useCreditNoteWork(creditNote: CreditNoteResponseDto, { data: invoice, isLoading }: InvoiceQuery, access: Access, name: string) {
  const vehicle = useCreditNoteVehicleReturn(creditNote, invoice?.vehicle_sale_id, access, name)
  const stock = useCreditNoteStockReturn(creditNote, invoice, access, stockTurn(vehicle), name)
  const returns = [...vehicle.actions, ...stock.actions]
  const isKnown = ![isLoading, vehicle.isLoading, stock.isLoading].some(Boolean)
  const print = useCreditNotePrintStep(creditNote, access, isKnown && returns.length === 0, name)
  const released = useCreditNoteReleasedDeliveries(creditNote, invoice, name)
  const reversal = useCreditNoteReversal(creditNote, stock.hasLines, name)
  const notices = [usePdfFailedNotice(creditNote, access), vehicle.notice, stock.notice, customerCreditNotice(invoice)]
  return {
    actions: [...returns, ...print, ...released.actions, ...reversal.actions],
    notices: notices.filter((notice) => notice !== null),
    cards: [released.card, stock.card, vehicle.card, reversal.card],
    dialogs: <>{vehicle.dialog}{released.dialog}</>,
  }
}

const longReasonCard = ({ reason }: CreditNoteResponseDto, title: string) =>
  isShortReason(reason) ? null : <PageCard key="reason" title={title}><p className="break-words">{reason}</p></PageCard>

/** Only a structured credit note has an archived e-invoice. */
const eInvoiceCard = ({ id, creditNumber, hasEInvoice }: CreditNoteResponseDto) =>
  hasEInvoice ? <EInvoiceDocumentCard key="e-invoice" parent="credit-notes" id={id} number={creditNumber ?? id} /> : null

function useBackToList() {
  const { t } = useTranslation('finance')
  return { to: APP_ROUTE_PATHS.creditNotes, label: t('creditNotes.detail.backToList') }
}

function CreditNoteRecord({ creditNote, invoiceQuery, title, name }: { creditNote: CreditNoteResponseDto; invoiceQuery: InvoiceQuery; title: string; name: string }) {
  const { t } = useTranslation('finance')
  const { access, canEditDraft } = useCreditNoteAccess(creditNote)
  const { data: invoice } = invoiceQuery
  const invoiceDate = invoice?.date?.slice(0, 10)
  const draft = useCreditNoteDraft({ id: creditNote.id, creditNote, canEditDraft, minDate: invoiceDate })
  const draftActions = useCreditNoteActions(creditNote, draft)
  const draftSteps = useCreditNoteDraftSteps(creditNote, draftActions, name)
  const work = useCreditNoteWork(creditNote, invoiceQuery, access, name)
  const reason = canEditDraft ? null : longReasonCard(creditNote, t('columns.reason'))
  const phone = useIsBelowWidth(640)
  // With their keys both keep what is typed when the phone is turned.
  const details = canEditDraft ? <CreditNoteDetailsCard key="details" draft={draft} invoiceDate={invoiceDate} /> : null
  const lines = <CreditNoteLines key="lines" creditNote={creditNote} originalInvoice={invoice} draft={draft} canEditDraft={canEditDraft} />
  const cards = [reason, ...work.cards, eInvoiceCard(creditNote)].filter(Boolean)

  return (
    <>
      <RecordPage
        back={useBackToList()}
        title={title}
        status={<StatusBadge status={creditNote.status} label={creditNoteStatusLabel(t, creditNote.status)} />}
        saveState={canEditDraft ? <DocumentSaveIndicator status={draft.saveStatus} /> : null}
        actions={[...draftSteps, ...work.actions]}
        facts={useCreditNoteFacts(creditNote, invoice, canEditDraft)}
        notices={work.notices}
        totals={useCreditNoteTotals(creditNote, invoice)}
        sideLabel={t('creditNotes.detail.creditInfo')}
        side={cards.length > 0 ? <>{cards}</> : null}
      >
        {phone ? [lines, details] : [details, lines]}
      </RecordPage>
      <FinalizeDialog
        open={canEditDraft && draftActions.finalizeOpen}
        billingError={creditNote.billingError === true}
        onOpenChange={draftActions.setFinalizeOpen}
        onConfirm={() => void draftActions.handleFinalize()}
      />
      {work.dialogs}
    </>
  )
}

export default function CreditNoteDetailPage() {
  const { t } = useTranslation('finance')
  React.useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const { id = '' } = useParams<{ id: string }>()
  const query = useCreditNote(id)
  const { data } = query
  const invoiceQuery = useInvoice(data?.originalInvoiceId ?? '')
  const name = useCreditNoteName(data, invoiceQuery.data)
  // Invoice and customer of a draft stand in the facts right below the title.
  const title = data?.creditNumber ?? t('creditNotes.title.draftPlain')
  useDocumentTitle(name)
  usePageBreadcrumbs({ listPath: APP_ROUTE_PATHS.creditNotes, currentLabel: data ? title : t('creditNotes.detail.loading') })
  return (
    <RecordState query={query} back={useBackToList()} notFound={t('creditNotes.detail.notFound')} failedTitle={t('creditNotes.detail.loadFailed')}>
      {(creditNote) => <CreditNoteRecord key={creditNote.id} creditNote={creditNote} invoiceQuery={invoiceQuery} title={title} name={name ?? title} />}
    </RecordState>
  )
}
