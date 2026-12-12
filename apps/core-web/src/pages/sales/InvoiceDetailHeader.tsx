import type { Access } from '@/access/access'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { InvoiceSettlementActions } from '@/components/finance/InvoiceSettlementActions'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { StatusBadge } from '@/components/status/StatusBadge'
import { InvoiceStatusBadge } from './InvoiceStatusBadge'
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

  return (
    <div className="flex flex-wrap items-center gap-3 max-sm:gap-y-2">
      <h1 className="whitespace-nowrap text-2xl font-semibold tracking-tight">
        {invoiceDisplayTitle(t, invoice) ?? t('shared.breadcrumbInvoice')}
      </h1>
      <InvoiceStatusBadge invoice={invoice} />
      {partiallyPaid ? (
        <StatusBadge status="PARTIAL" label={t('invoices.paymentState.partiallyPaid')} />
      ) : null}
      {coverageLabelKey ? (
        <StatusBadge status="PARTIAL" label={t(coverageLabelKey)} />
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

function InvoiceDetailActions({
  invoice,
  coverageStatus,
  access,
  canManageCreditNote,
  showSettlement,
  onCreateCreditNote,
  onDownloadPdf,
  isDownloadingPdf,
}: InvoiceDetailActionsProps) {
  const { t } = useTranslation('sales')
  const record = { ...invoice, coverageStatus }
  const context = { onCreateCreditNote, onDownloadPdf }
  const { createCreditNote, downloadPdf } = invoiceDetailActions(t)
  usePublishCurrentRecordActions(
    'invoice', record, isDownloadingPdf ? [createCreditNote] : [createCreditNote, downloadPdf],
    context, access, invoice.invoice_number ?? invoice.id,
  )
  const showCreditNoteGuidance = isInvoiceCreditEligible(invoice) && !canManageCreditNote

  return (
    <div className="flex flex-col items-end gap-2 max-sm:items-stretch">
      {showCreditNoteGuidance ? (
        <p className="max-w-sm text-right text-xs text-muted-foreground max-sm:max-w-none max-sm:text-left">
          {t('invoices.detail.creditNoteGuidance')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-start justify-end gap-2 max-sm:flex-col max-sm:items-stretch">
        {showSettlement ? (
          <InvoiceSettlementActions
            invoiceId={invoice.id}
            invoiceStatus={invoice.status}
            access={access}
          />
        ) : null}
        <AuditHistoryLink record="invoice" id={invoice.id} />
        <RegistryActionButton action={createCreditNote} record={record} runContext={context} access={access} />
        <RegistryActionButton
          action={downloadPdf}
          record={record}
          runContext={context}
          access={access}
          variant="default"
          loading={isDownloadingPdf}
          label={isDownloadingPdf ? t('invoices.detail.generatingPdf') : undefined}
        />
      </div>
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
