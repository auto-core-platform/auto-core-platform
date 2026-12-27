import type { Access } from '@/access/access'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { useSetActiveSite } from '@/api/sites'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'
import { useInvoiceSite, type InvoiceSiteState } from './use-invoice-site'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { InvoiceSettlementActions } from '@/components/finance/InvoiceSettlementActions'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { StatusBadge } from '@/components/status/StatusBadge'
import { InvoicePreviewDialog } from './InvoicePreviewDialog'
import { InvoiceSendDialog } from './InvoiceSendDialog'
import { useInvoiceSend } from './use-invoice-send'
import { InvoiceStatusBadge, showInvoiceStatusBadge } from './InvoiceStatusBadge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { AuditHistoryLink } from '@/components/audit/AuditHistoryLink'
import { invoiceDetailActions, isInvoiceCreditEligible } from '@/features/actions/invoice-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { isInvoicePartiallyPaid } from './invoice-balance-display'
import { invoiceDisplayTitle } from './invoice-display-title'

type CoverageStatus = InvoiceCreditContextResponseDto['coverageStatus']

const COVERAGE_LABEL_KEYS: Partial<
  Record<CoverageStatus, 'invoices.detail.creditFully' | 'invoices.detail.creditPartially'>
> = {
  FULLY_CREDITED: 'invoices.detail.creditFully',
  PARTIALLY_CREDITED: 'invoices.detail.creditPartially',
}

interface InvoiceDetailHeaderProps {
  invoice: Invoice
  creditContext?: InvoiceCreditContextResponseDto
  access: Access
  canManageCreditNote: boolean
  showSettlement: boolean
  onCreateCreditNote: () => void
  onRequestCreditNote: () => void
  onDownloadPdf: () => Promise<unknown>
  isDownloadingPdf: boolean
}

type InvoiceDetailActionsProps = Omit<InvoiceDetailHeaderProps, 'creditContext'> & {
  coverageStatus?: CoverageStatus
}

function InvoiceDetailTitle({ invoice, coverageStatus }: { invoice: Invoice; coverageStatus?: CoverageStatus }) {
  const { t } = useTranslation('sales')
  const coverageLabelKey = coverageStatus ? COVERAGE_LABEL_KEYS[coverageStatus] : undefined
  const partiallyPaid = isInvoicePartiallyPaid(invoice)
  const site = useInvoiceSite(invoice)

  return (
    <div className="flex flex-wrap items-center gap-3 max-sm:gap-y-2">
      <h1 className="whitespace-nowrap text-2xl font-semibold tracking-tight">
        {invoiceDisplayTitle(t, invoice) ?? t('shared.breadcrumbInvoice')}
      </h1>
      {showInvoiceStatusBadge(invoice) ? <InvoiceStatusBadge invoice={invoice} /> : null}
      {partiallyPaid ? (
        <StatusBadge status="PARTIAL" label={t('invoices.paymentState.partiallyPaid')} />
      ) : null}
      {coverageLabelKey ? (
        <StatusBadge status="PARTIAL" label={t(coverageLabelKey)} />
      ) : null}
      {site.multiSite && site.siteName ? (
        <span
          data-testid="invoice-site-badge"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground"
        >
          <MapPin aria-hidden="true" className="size-4 shrink-0" />
          {site.siteName}
        </span>
      ) : null}
      {invoice.customer ? (
        <CustomerBlockBadge
          blockLevel={invoice.customer.block_level}
          blockReason={invoice.customer.block_reason}
        />
      ) : null}
    </div>
  )
}

interface InvoiceActionContext {
  onCreateCreditNote: () => void
  onRequestCreditNote: () => void
  onDownloadPdf: () => Promise<unknown>
  onOpenPreview: () => void
  onSend: () => void
}

/** Credit note, preview and PDF. A draft has no PDF: its preview is the primary action. */
function InvoiceActionButtons({
  invoice,
  record,
  context,
  access,
  isDownloadingPdf,
  send,
}: {
  invoice: Invoice
  record: Invoice & { coverageStatus?: CoverageStatus }
  context: InvoiceActionContext
  access: Access
  isDownloadingPdf: boolean
  send: ReturnType<typeof useInvoiceSend>
}) {
  const { t } = useTranslation('sales')
  const { createCreditNote, requestCreditNote, downloadPdf, preview } = invoiceDetailActions(t)
  const isDraft = invoice.status === 'DRAFT'
  return (
    <>
      <RegistryActionButton action={createCreditNote} record={record} runContext={context} access={access} />
      <RegistryActionButton action={requestCreditNote} record={record} runContext={context} access={access} />
      <RegistryActionButton
        action={preview}
        record={record}
        runContext={context}
        access={access}
        variant={isDraft ? 'default' : 'outline'}
      />
      <RegistryActionButton action={send.action} record={record} runContext={context} access={access} variant="default" />
      {isDraft ? null : (
        <RegistryActionButton
          action={downloadPdf}
          record={record}
          runContext={context}
          access={access}
          variant={send.offered ? 'outline' : 'default'}
          loading={isDownloadingPdf}
          label={isDownloadingPdf ? t('invoices.detail.generatingPdf') : undefined}
        />
      )}
    </>
  )
}

/** The always-offered actions plus each optional one whose flag is set. */
function publishedActions<T>(base: T[], optional: T[], enabled: boolean[]): T[] {
  return [...base, ...optional.filter((_action, index) => enabled[index])]
}

/** Switching the active site to the invoice's site, offered only when the member may activate it. */
function useInvoiceSiteSwitch(site: InvoiceSiteState) {
  const setActiveSite = useSetActiveSite()
  const mutateSite = setActiveSite.mutateAsync
  const switchSiteTo = useCallback(
    (siteId: string) => {
      mutateSite(siteId).catch((error: unknown) => toast.error(shellSwitchSiteFailedMessage(error)))
    },
    [mutateSite],
  )
  return {
    switchableSiteId: site.isOtherSite && site.canSwitch ? site.siteId : null,
    switchSiteTo,
    isSwitching: setActiveSite.isPending,
  }
}

function hasPdfAction(invoice: Invoice, isDownloadingPdf: boolean) {
  return invoice.status !== 'DRAFT' && !isDownloadingPdf
}

function CreditNoteGuidance({ show }: { show: boolean }) {
  const { t } = useTranslation('sales')
  if (!show) return null
  return (
    <p className="max-w-sm text-right text-xs text-muted-foreground max-sm:max-w-none max-sm:text-left">
      {t('invoices.detail.creditNoteGuidance')}
    </p>
  )
}

function InvoiceDetailActions({
  invoice,
  coverageStatus,
  access,
  canManageCreditNote,
  showSettlement,
  onCreateCreditNote,
  onRequestCreditNote,
  onDownloadPdf,
  isDownloadingPdf,
}: InvoiceDetailActionsProps) {
  const { t } = useTranslation('sales')
  const site = useInvoiceSite(invoice)
  const { switchableSiteId, switchSiteTo, isSwitching } = useInvoiceSiteSwitch(site)
  const record = { ...invoice, coverageStatus, switchableSiteId }
  const [previewOpen, setPreviewOpen] = useState(false)
  const send = useInvoiceSend(invoice, access)
  const { open: onSend } = send
  const context = useMemo(
    () => ({ onCreateCreditNote, onRequestCreditNote, onDownloadPdf, onOpenPreview: () => setPreviewOpen(true), onSend, switchSite: switchSiteTo }),
    [onCreateCreditNote, onRequestCreditNote, onDownloadPdf, onSend, switchSiteTo],
  )
  const { createCreditNote, requestCreditNote, downloadPdf, preview, switchSite } = invoiceDetailActions(t, site.siteName)
  // A draft has no PDF (its preview is the customer document); a running PDF download hides the PDF action.
  const withPdf = hasPdfAction(invoice, isDownloadingPdf)
  usePublishCurrentRecordActions(
    'invoice', record,
    publishedActions([createCreditNote, requestCreditNote, preview, send.action], [downloadPdf, switchSite], [withPdf, Boolean(switchableSiteId)]),
    context, access, invoice.invoice_number ?? invoice.id,
  )

  return (
    <div className="flex flex-col items-end gap-2 max-sm:items-stretch">
      <CreditNoteGuidance show={isInvoiceCreditEligible(invoice) && !canManageCreditNote} />
      <div className="flex flex-wrap items-start justify-end gap-2 max-sm:flex-col max-sm:items-stretch">
        {switchableSiteId ? (
          <RegistryActionButton action={switchSite} record={record} runContext={context} access={access} variant="default" loading={isSwitching} />
        ) : null}
        {showSettlement ? (
          <InvoiceSettlementActions
            invoiceId={invoice.id}
            invoiceStatus={invoice.status}
            access={access}
            siteId={site.siteId}
          />
        ) : null}
        <AuditHistoryLink record="invoice" id={invoice.id} />
        <InvoiceActionButtons
          invoice={invoice}
          record={record}
          context={context}
          access={access}
          isDownloadingPdf={isDownloadingPdf}
          send={send}
        />
      </div>
      <InvoicePreviewDialog invoiceId={invoice.id} open={previewOpen} onClose={() => setPreviewOpen(false)} />
      {send.offered ? <InvoiceSendDialog invoice={invoice} access={access} open={send.isOpen} onClose={send.close} /> : null}
    </div>
  )
}

export function InvoiceDetailHeader({ creditContext, ...props }: InvoiceDetailHeaderProps) {
  const coverageStatus = creditContext?.coverageStatus

  return (
    <div className={cn(PAGE_HEADER_ROW, PHONE_TOUCH_CONTROLS, 'max-sm:flex-col max-sm:flex-nowrap max-sm:items-stretch')}>
      <InvoiceDetailTitle invoice={props.invoice} coverageStatus={coverageStatus} />
      <InvoiceDetailActions {...props} coverageStatus={coverageStatus} />
    </div>
  )
}
