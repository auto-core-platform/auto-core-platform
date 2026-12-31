import { useCallback, useState } from 'react'
import { MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useInvoice } from '@/api/sales'
import type { Invoice } from '@/api/types'
import { useInvoiceCreditContext } from '@/api/useCreditNotes'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { CreateCreditNoteDialog } from '@/components/finance/create-credit-note-dialog-content'
import { CreditNoteRequestDialog } from '@/components/finance/credit-note-request-dialog'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { InvoicePaymentDialogs } from '@/components/finance/InvoicePaymentDialogs'
import { useInvoicePayments } from '@/components/finance/use-invoice-payments'
import { RecordPage } from '@/components/page/RecordPage'
import { RecordState } from '@/components/page/RecordState'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canCreateInvoiceCreditNote, canRequestCreditNote, invoicePdfConfig, isCollectiveInvoice, isInvoiceCreditEligible } from '@/features/actions/invoice-actions'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canManageCreditNotes, canReadCreditNotes } from '@/lib/credit-note-quantity'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { invoiceDisplayTitle } from './invoice-display-title'
import { InvoiceAmountsCard } from './InvoiceAmountsCard'
import { InvoiceLines } from './InvoiceLines'
import { InvoiceOverdueBadge } from './InvoiceOverdueBadge'
import { InvoicePreviewDialog } from './InvoicePreviewDialog'
import { InvoiceSendDialog } from './InvoiceSendDialog'
import { InvoiceSide } from './InvoiceSide'
import { InvoiceStateBadges } from './InvoiceStatusBadge'
import { asksForPayment, useInvoiceFacts } from './use-invoice-facts'
import { useInvoiceHandover } from './use-invoice-handover'
import { useInvoiceLines } from './use-invoice-lines'
import { useInvoiceNotices } from './use-invoice-notices'
import { useInvoiceSend } from './use-invoice-send'
import { useInvoiceSite, type InvoiceSiteState } from './use-invoice-site'
import { useInvoiceSteps } from './use-invoice-steps'
import { useInvoiceTotals } from './use-invoice-totals'

/** What was and what can still be credited, with the two dialogs; Cmd+K opens them through the address. */
function useInvoiceCreditNotes(invoice: Invoice) {
  const access = useAccess()
  const canManage = canManageCreditNotes(access)
  // A draft has no creditable lines.
  const { data: context } = useInvoiceCreditContext(canReadCreditNotes(access) && invoice.status !== 'DRAFT' ? invoice.id : '')
  const create = useActionDialogParam(ENTITY_ACTION_IDS.invoiceCreateCreditNote)
  const request = useActionDialogParam(ENTITY_ACTION_IDS.invoiceRequestCreditNote)
  const creditable = canCreateInvoiceCreditNote({ ...invoice, coverageStatus: context?.coverageStatus })
  return {
    context,
    canManage,
    canRequest: canRequestCreditNote(access),
    showGuidance: isInvoiceCreditEligible(invoice) && !isCollectiveInvoice(invoice) && !canManage,
    create: { open: create.open && creditable, onOpenChange: create.onOpenChange },
    request: { open: request.open && creditable, onOpenChange: request.onOpenChange },
  }
}

type CreditNotes = ReturnType<typeof useInvoiceCreditNotes>

function CreditNoteDialogs({ invoice, creditNotes, siteTimezone }: { invoice: Invoice; creditNotes: CreditNotes; siteTimezone?: string }) {
  const navigate = useNavigate()
  return (
    <>
      {creditNotes.canRequest ? <CreditNoteRequestDialog invoice={invoice} {...creditNotes.request} /> : null}
      {creditNotes.canManage ? (
        <CreateCreditNoteDialog
          invoice={invoice}
          {...creditNotes.create}
          onCreated={(id) => navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', id))}
          siteTimezone={siteTimezone}
        />
      ) : null}
    </>
  )
}

/** How urgent the money is, then where the invoice belongs. */
function InvoiceBadges({ invoice, site }: { invoice: Invoice; site: InvoiceSiteState }) {
  const { t } = useTranslation('sales')
  const isOverdue = getInvoiceOverdueDays(invoice) > 0
  return (
    <>
      <InvoiceOverdueBadge invoice={invoice} />
      {asksForPayment(invoice) && !isOverdue ? <StatusBadge status="PARTIAL" label={t('invoices.detail.payNow')} /> : null}
      {site.multiSite && site.siteName ? (
        <span data-testid="invoice-site-badge" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <MapPin aria-hidden="true" className="size-4 shrink-0" />
          {site.siteName}
        </span>
      ) : null}
      <CustomerBlockBadge blockLevel={invoice.customer.block_level} blockReason={invoice.customer.block_reason} />
    </>
  )
}

/** At another site the settlement endpoints answer 404 (AUT-2848): no reads there, only the way to the right site. */
function usePayments(invoice: Invoice, site: InvoiceSiteState) {
  const isIssued = isSettleableStatus(invoice.status) || invoice.status === 'PAID'
  return useInvoicePayments(invoice, site.siteId, { readable: !site.isOtherSite, visible: !site.isOtherSite && isIssued })
}

/** Everything the page knows about the invoice, and the steps that follow from it. */
function useInvoiceRecord(invoice: Invoice) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const site = useInvoiceSite(invoice)
  const [isPreviewOpen, setPreviewOpen] = useState(false)
  const creditNotes = useInvoiceCreditNotes(invoice)
  const payments = usePayments(invoice, site)
  const send = useInvoiceSend(invoice, access)
  const pdf = usePdfDownload(invoicePdfConfig(invoice, t))
  const lines = useInvoiceLines(invoice)
  const handover = useInvoiceHandover(invoice, lines.order)
  const { onOpenChange: setCreateOpen } = creditNotes.create
  const { onOpenChange: setRequestOpen } = creditNotes.request
  const { actions, mainId } = useInvoiceSteps(invoice, {
    site,
    coverageStatus: creditNotes.context?.coverageStatus,
    payments,
    send,
    handover,
    pdf,
    onCreateCreditNote: useCallback(() => setCreateOpen(true), [setCreateOpen]),
    onRequestCreditNote: useCallback(() => setRequestOpen(true), [setRequestOpen]),
    onOpenPreview: useCallback(() => setPreviewOpen(true), []),
  })
  const preview = { open: isPreviewOpen, onClose: () => setPreviewOpen(false) }
  return { access, site, creditNotes, payments, send, lines, preview, actions, mainId }
}

function InvoiceView({ invoice, title, back }: { invoice: Invoice; title: string; back: { to: string; label: string } }) {
  const { t } = useTranslation('sales')
  const { access, site, creditNotes, payments, send, lines, preview, actions, mainId } = useInvoiceRecord(invoice)
  const facts = useInvoiceFacts(invoice, lines.order?.order_number)
  const totals = useInvoiceTotals(invoice)
  const notices = useInvoiceNotices(invoice, { site, payments, groupsFailed: lines.groupsFailed })

  return (
    <>
      <RecordPage
        back={back}
        title={title}
        status={<InvoiceStateBadges invoice={invoice} coverageStatus={creditNotes.context?.coverageStatus} />}
        badges={<InvoiceBadges invoice={invoice} site={site} />}
        actions={actions}
        facts={facts}
        notices={notices}
        totals={totals}
        sideLabel={t('invoices.detail.sideLabel')}
        side={
          <InvoiceSide
            invoice={invoice}
            savings={lines.savings}
            payments={payments}
            mainId={mainId}
            creditContext={creditNotes.context}
            showCreditNoteGuidance={creditNotes.showGuidance}
          />
        }
      >
        <InvoiceLines invoice={invoice} state={lines} remainingLines={creditNotes.context?.remainingLines} />
        <InvoiceAmountsCard invoice={invoice} totals={totals} />
      </RecordPage>
      <InvoicePaymentDialogs payments={payments} />
      <CreditNoteDialogs invoice={invoice} creditNotes={creditNotes} siteTimezone={payments.settlement?.siteTimezone} />
      <InvoicePreviewDialog invoiceId={invoice.id} {...preview} />
      <InvoiceSendDialog invoice={invoice} access={access} open={send.isOpen} onClose={send.close} />
    </>
  )
}

export default function InvoiceDetailPage() {
  const { t } = useTranslation('sales')
  const { id = '' } = useParams<{ id: string }>()
  const query = useInvoice(id)
  const number = invoiceDisplayTitle(t, query.data)
  const title = number ?? t('shared.breadcrumbInvoice')
  const back = { to: APP_ROUTE_PATHS.salesInvoices, label: t('invoices.detail.back') }
  useDocumentTitle(number)
  usePageBreadcrumbs({ listPath: APP_ROUTE_PATHS.salesInvoices, currentLabel: title })

  return (
    <RecordState query={query} back={back} notFound={t('invoices.detail.notFound')} failedTitle={t('invoices.detail.loadFailed')}>
      {(invoice) =>
        // The draft of a sales order has its own editor.
        invoice.status === 'DRAFT' && invoice.sales_order_id ? (
          <Navigate to={APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', invoice.id)} replace />
        ) : (
          <InvoiceView key={invoice.id} invoice={invoice} title={title} back={back} />
        )
      }
    </RecordState>
  )
}
