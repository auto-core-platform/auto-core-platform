import { useEffect } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useInvoice } from '@/api/sales'
import { useInvoiceCreditContext } from '@/api/useCreditNotes'
import type { Invoice } from '@/api/types'
import { CreateCreditNoteDialog } from '@/components/finance/create-credit-note-dialog-content'
import { CreditNoteRequestDialog } from '@/components/finance/credit-note-request-dialog'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { InvoicePaymentsCard } from '@/components/finance/InvoicePaymentsCard'
import { InvoiceAdvanceOffset } from '@/components/finance/invoice-advance-offset'
import { InvoiceSettlementPanel } from '@/components/finance/InvoiceSettlementPanel'
import { InvoiceRegisterReceipts } from '@/components/finance/register-payment/InvoiceRegisterReceipts'
import { useInvoiceSettlement } from '@/api/useInvoiceSettlement'
import type { SettlementResponse } from '@/api/useInvoiceSettlement'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { getErrorStatus } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canManageCreditNotes, canReadCreditNotes } from '@/lib/credit-note-quantity'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import type { UsePdfDownloadResult } from '@/hooks/usePdfDownload'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { formatDateShort } from '@/lib/format'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canCreateInvoiceCreditNote, canRequestCreditNote, invoicePdfConfig } from '@/features/actions/invoice-actions'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { CreditNoteRequestsCard } from './CreditNoteRequestsCard'
import { InvoiceDetailHeader } from './InvoiceDetailHeader'
import { InvoiceDunningSection } from '@/components/finance/dunning/record-section'
import { InvoiceOtherSiteNotice } from './InvoiceOtherSiteNotice'
import { useInvoiceSite, type InvoiceSiteState } from './use-invoice-site'
import { InvoiceLineItemsCard } from './InvoiceLineItemsCard'
import { InvoiceCustomerRow, InvoiceOriginOrderRow, InvoiceVehicleRow } from './invoice-info-links'
import { InvoiceHandoverCard } from './InvoiceHandoverCard'
import { EInvoiceDocumentCard } from '@/components/e-invoice/EInvoiceDocumentCard'
import { InvoiceDeliveryCard } from './InvoiceDeliveryCard'
import { InvoiceWorkshopOrderCard } from './InvoiceWorkshopOrderCard'
import { isWorkshopDraft } from '@/features/actions/invoice-actions'
import { RelatedCreditNotesCard } from './RelatedCreditNotesCard'
import { toNumber } from './invoice-detail-lines'
import { CustomerCreditNotice } from '@/components/finance/CustomerCreditNotice'
import { resolveSettlementOutstanding } from './invoice-balance-display'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { InvoiceOverdueBadge } from './InvoiceOverdueBadge'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { invoiceDisplayTitle } from './invoice-display-title'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'

const formatDate = (value: string) => formatDateShort(value)

/** Supply date or period; falls back to the invoice date like the PDF does. */
function formatSupplyPeriod(invoice: Invoice): string {
  const from = invoice.supply_date_from ?? invoice.date
  const to = invoice.supply_date_to
  const fromLabel = formatDate(String(from))
  const toLabel = to ? formatDate(String(to)) : null
  return toLabel && toLabel !== fromLabel ? `${fromLabel} – ${toLabel}` : fromLabel
}

type InvoiceQuery = Pick<ReturnType<typeof useInvoice>, 'data' | 'isLoading' | 'isPending' | 'isError' | 'error'>

/** Message shown instead of the invoice when it failed to load or does not exist. */
function invoicePlaceholder(t: TFunction<'sales'>, query: InvoiceQuery): string | null {
  if (query.isError) {
    return getErrorStatus(query.error) === 404
      ? t('invoices.detail.notFound')
      : translateSalesApiError(t, query.error, 'errors.loadFailed')
  }
  if (query.isPending || query.isLoading) return null
  return query.data ? null : t('invoices.detail.notFound')
}

function customerDisplayName(customer: Invoice['customer']) {
  return customer.type === 'COMPANY' && customer.company_name
    ? customer.company_name
    : `${customer.first_name} ${customer.last_name}`.trim()
}

function useInvoicePageTitle(invoice: Invoice | undefined) {
  const { t } = useTranslation('sales')
  const invoiceNumber = invoiceDisplayTitle(t, invoice)
  useDocumentTitle(invoiceNumber)
  usePageBreadcrumbs({
    listPath: APP_ROUTE_PATHS.salesInvoices,
    currentLabel: invoiceNumber ?? t('shared.breadcrumbInvoice'),
  })
}

/** Credit-note permission, the invoice's credit context, and the create dialog. */
function useInvoiceCreditNotes(invoiceId: string, invoice: Invoice | undefined) {
  const navigate = useNavigate()
  const access = useAccess()
  const canManage = canManageCreditNotes(access)
  const canRead = canReadCreditNotes(access)
  // A draft has no creditable lines; fetching only once the invoice is loaded and issued means the first fetch is the right one.
  const { data: context } = useInvoiceCreditContext(canRead && invoice && invoice.status !== 'DRAFT' ? invoiceId : '')
  const { open: dialogOpen, onOpenChange: setDialogOpen } = useActionDialogParam(ENTITY_ACTION_IDS.invoiceCreateCreditNote)

  const { open: requestOpen, onOpenChange: setRequestOpen } = useActionDialogParam(ENTITY_ACTION_IDS.invoiceRequestCreditNote)
  const creditable = Boolean(invoice && canCreateInvoiceCreditNote({
    ...invoice,
    coverageStatus: context?.coverageStatus,
  }))

  return {
    canManage,
    canRequest: canRequestCreditNote(access),
    access,
    context,
    dialogOpen: dialogOpen && creditable,
    setDialogOpen,
    requestOpen: requestOpen && creditable,
    setRequestOpen,
    openCreditNote: (creditNoteId: string) =>
      navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', creditNoteId)),
  }
}

function useInvoicePdfDownload(invoice: Invoice | undefined) {
  const { t } = useTranslation('sales')
  return usePdfDownload(invoicePdfConfig(invoice, t))
}

interface InvoiceDetailViewProps {
  invoice: Invoice
  settlement?: SettlementResponse
  creditNotes: ReturnType<typeof useInvoiceCreditNotes>
  pdf: UsePdfDownloadResult
}

/** AUT-4520: due on the invoice day and still open: ask for the payment, without blocking anything. */
function asksForPayment(invoice: Invoice) {
  return isSettleableStatus(invoice.status) && invoice.payment_terms?.days === 0 && Number(invoice.outstanding_amount ?? 0) > 0
}

/** AUT-3315: a draft has no invoice date yet, and only a hand-set due date is final. */
function InvoiceDateRows({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  const isDraft = invoice.status === 'DRAFT'
  const setOnIssue = t('invoices.draft.setOnIssue')
  return (
    <>
      <div>
        <div className="text-muted-foreground">{t('invoices.detail.date')}</div>
        <div className="font-medium">{isDraft ? setOnIssue : formatDate(invoice.date)}</div>
      </div>
      <div>
        <div className="text-muted-foreground">{t('invoices.detail.dueDate')}</div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={getInvoiceOverdueDays(invoice) > 0 ? 'font-medium text-destructive' : 'font-medium'}>
            {isDraft && !invoice.due_date_manual ? setOnIssue : formatDate(invoice.due_date)}
          </span>
          <InvoiceOverdueBadge invoice={invoice} />
        </div>
        {asksForPayment(invoice) && <p className="font-medium text-warning">{t('invoices.detail.payNow')}</p>}
      </div>
    </>
  )
}

function InvoiceInfoCard({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('invoices.detail.invoiceInfo')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <InvoiceCustomerRow invoice={invoice} name={customerDisplayName(invoice.customer)} />
        <InvoiceOriginOrderRow invoice={invoice} />
        <InvoiceVehicleRow invoice={invoice} />
        <InvoiceDateRows invoice={invoice} />
        <div>
          <div className="text-muted-foreground">{t('invoices.detail.supplyDate')}</div>
          <div className="font-medium">{formatSupplyPeriod(invoice)}</div>
        </div>
        {invoice.payment_terms?.text ? (
          <div>
            <div className="text-muted-foreground">{t('invoices.detail.paymentTerms')}</div>
            <div className="font-medium">{invoice.payment_terms.text}</div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function settlementVisible(invoice: Invoice, isOtherSite: boolean) {
  return !isOtherSite && (isSettleableStatus(invoice.status) || invoice.status === 'PAID')
}

function InvoiceSettlementSection({
  invoice,
  settlement,
  site,
  showSettlement,
}: {
  invoice: Invoice
  settlement?: SettlementResponse
  site: InvoiceSiteState
  showSettlement: boolean
}) {
  return (
    <>
      {site.isOtherSite ? <InvoiceOtherSiteNotice siteName={site.siteName} canSwitch={site.canSwitch} /> : null}
      {showSettlement ? (
        <>
          <InvoiceSettlementPanel
            outstanding={toNumber(resolveSettlementOutstanding(settlement?.outstanding, invoice))}
            payment={settlement?.payment}
            rksvMode={settlement?.rksvMode}
            siteTimezone={settlement?.siteTimezone}
          />
          <InvoiceAdvanceOffset invoiceId={invoice.id} invoiceStatus={invoice.status} />
          <InvoiceRegisterReceipts settlement={settlement} siteId={site.siteId} invoiceId={invoice.id} />
          <InvoicePaymentsCard
            settlement={settlement}
            invoiceId={invoice.id}
            invoiceStatus={invoice.status}
            invoiceNumber={invoice.invoice_number}
            customerName={customerDisplayName(invoice.customer)}
          />
        </>
      ) : null}
    </>
  )
}

function InvoiceDetailView({ invoice, settlement, creditNotes, pdf }: InvoiceDetailViewProps) {
  const site = useInvoiceSite(invoice)
  // At another site the settlement endpoints answer 404 (AUT-2848): no panel, no reads, a way to the right site.
  const showSettlement = settlementVisible(invoice, site.isOtherSite)

  return (
    <div className="space-y-6">
      <InvoiceDetailHeader
        invoice={invoice}
        creditContext={creditNotes.context}
        access={creditNotes.access}
        canManageCreditNote={creditNotes.canManage}
        showSettlement={showSettlement}
        onCreateCreditNote={() => creditNotes.setDialogOpen(true)}
        onRequestCreditNote={() => creditNotes.setRequestOpen(true)}
        onDownloadPdf={pdf.download}
        isDownloadingPdf={pdf.isLoading}
      />

      {isWorkshopDraft(invoice) ? <InvoiceWorkshopOrderCard invoice={invoice} /> : null}

      <CustomerCreditNotice amount={invoice.customer_credit_amount} />

      <InvoiceSettlementSection invoice={invoice} settlement={settlement} site={site} showSettlement={showSettlement} />

      <InvoiceHandoverCard invoice={invoice} />

      {invoice.has_e_invoice ? (
        <EInvoiceDocumentCard parent="invoices" id={invoice.id} number={invoice.invoice_number ?? invoice.id} />
      ) : null}

      <CreditNoteRequestsCard requests={creditNotes.context?.requests} />

      <RelatedCreditNotesCard creditContext={creditNotes.context} />

      {creditNotes.canRequest ? (
        <CreditNoteRequestDialog invoice={invoice} open={creditNotes.requestOpen} onOpenChange={creditNotes.setRequestOpen} />
      ) : null}

      {creditNotes.canManage ? (
        <CreateCreditNoteDialog
          invoice={invoice}
          open={creditNotes.dialogOpen}
          onOpenChange={creditNotes.setDialogOpen}
          onCreated={creditNotes.openCreditNote}
          siteTimezone={settlement?.siteTimezone}
        />
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="space-y-6 lg:col-span-1">
          <InvoiceInfoCard invoice={invoice} />
        </div>

        <div className="min-w-0 lg:col-span-2">
          <InvoiceLineItemsCard invoice={invoice} remainingLines={creditNotes.context?.remainingLines} />
        </div>
      </div>

      <InvoiceDeliveryCard invoice={invoice} />

      <InvoiceDunningSection invoice={invoice} />

      <RecordTasksCard type="invoice" id={invoice.id} />
    </div>
  )
}

/** The settlement read is site-bound: an invoice of another site (or not yet loaded) is not read, it would 404 (AUT-2848). */
function useSiteBoundSettlement(invoice: Invoice | undefined) {
  const site = useInvoiceSite(invoice)
  return useInvoiceSettlement(invoice && !site.isOtherSite ? invoice.id : undefined).data
}

export default function InvoiceDetailPage() {
  const { t } = useTranslation('sales')
  useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  const { id = '' } = useParams<{ id: string }>()
  const invoiceQuery = useInvoice(id)
  const invoice = invoiceQuery.data
  const settlement = useSiteBoundSettlement(invoice)
  useInvoicePageTitle(invoice)
  const creditNotes = useInvoiceCreditNotes(id, invoice)
  const pdf = useInvoicePdfDownload(invoice)

  if (invoiceQuery.isPending || invoiceQuery.isLoading) return <DetailSkeleton label={t('invoices.detail.loading')} />
  const placeholder = invoicePlaceholder(t, invoiceQuery)
  if (placeholder !== null || !invoice) {
    return (
      <Empty>
        <EmptyDescription>{placeholder}</EmptyDescription>
      </Empty>
    )
  }

  if (invoice.status === 'DRAFT' && invoice.sales_order_id) {
    return (
      <Navigate
        to={APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', invoice.id)}
        replace
      />
    )
  }

  return <InvoiceDetailView invoice={invoice} settlement={settlement} creditNotes={creditNotes} pdf={pdf} />
}
