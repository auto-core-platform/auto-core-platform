import { useTranslation } from 'react-i18next'

import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { DataTableStatusFilterChips } from '@/components/data-table/data-table-status-filter-chips'
import { StatusBadge } from '@/components/status/StatusBadge'

import { isInvoicePartiallyPaid } from './invoice-balance-display'

type InvoiceStatusFields = Pick<Invoice, 'status' | 'paid_amount' | 'outstanding_amount' | 'credited_amount' | 'payment_state'>

/** Issued invoices (FINALIZED from sales orders, ISSUED from the workshop) are the same state for the reader. */
function isIssued(status: string): boolean {
  return status === 'FINALIZED' || status === 'ISSUED'
}

/** Display state of an issued invoice from its payment balance; other statuses keep their own label. */
type DisplayState = { status: string; labelKey?: 'invoices.paymentState.open' | 'invoices.paymentState.credited' | 'invoices.paymentState.writtenOff' }

function resolveDisplayState(invoice: InvoiceStatusFields): DisplayState {
  // AUT-4237: nothing open because it was given up, not because it was paid.
  if (invoice.payment_state === 'WRITTEN_OFF') return { status: 'WRITTEN_OFF', labelKey: 'invoices.paymentState.writtenOff' }
  if (!isIssued(invoice.status)) return { status: invoice.status }
  const settled = invoice.outstanding_amount != null && Number(invoice.outstanding_amount) <= 0
  if (!settled) return { status: 'OPEN', labelKey: 'invoices.paymentState.open' }
  if (Number(invoice.paid_amount) > 0) return { status: 'PAID' }
  if (!(Number(invoice.credited_amount) > 0)) return { status: 'OPEN', labelKey: 'invoices.paymentState.open' }
  return { status: 'CREDITED', labelKey: 'invoices.paymentState.credited' }
}

/** A partly paid issued invoice shows "Teilweise bezahlt" only; the generic "Offen" badge would repeat it. */
export function showInvoiceStatusBadge(invoice: InvoiceStatusFields): boolean {
  return !(isIssued(invoice.status) && isInvoicePartiallyPaid(invoice))
}

/**
 * Whether an active single-status filter already says what the row badge would say. A credited or paid
 * FINALIZED/ISSUED row differs from the "Offen" chip, so it keeps its badge.
 */
export function isStatusImpliedByFilter(invoice: InvoiceStatusFields, filteredStatus: string | undefined): boolean {
  if (!filteredStatus || invoice.status !== filteredStatus) return false
  return !isIssued(invoice.status) || resolveDisplayState(invoice).status === 'OPEN'
}

/** Status filter chips of the invoice list: issued statuses read "Offen" like the rows. */
export function InvoiceStatusFilterChips({
  statusFilter,
  onRemoveStatus,
}: {
  statusFilter: string | undefined
  onRemoveStatus: (status: string) => void
}) {
  const { t } = useTranslation('sales')
  return (
    <DataTableStatusFilterChips
      statusFilter={statusFilter}
      resolveLabel={(status) => (isIssued(status) ? t('invoices.paymentState.open') : undefined)}
      onRemoveStatus={onRemoveStatus}
    />
  )
}

const COVERAGE_LABEL_KEYS = {
  FULLY_CREDITED: 'invoices.detail.creditFully',
  PARTIALLY_CREDITED: 'invoices.detail.creditPartially',
} as const

/** Every state badge of one invoice; the invoice page and the sales order card show the same set (AUT-3380). */
export function InvoiceStateBadges({
  invoice,
  coverageStatus,
}: {
  invoice: InvoiceStatusFields
  coverageStatus?: InvoiceCreditContextResponseDto['coverageStatus']
}) {
  const { t } = useTranslation('sales')
  return (
    <>
      {showInvoiceStatusBadge(invoice) ? <InvoiceStatusBadge invoice={invoice} /> : null}
      {isInvoicePartiallyPaid(invoice) ? (
        <StatusBadge status="PARTIAL" label={t('invoices.paymentState.partiallyPaid')} />
      ) : null}
      {coverageStatus && coverageStatus !== 'NONE' ? (
        <StatusBadge status="PARTIAL" label={t(COVERAGE_LABEL_KEYS[coverageStatus])} />
      ) : null}
    </>
  )
}

export function InvoiceStatusBadge({ invoice }: { invoice: InvoiceStatusFields }) {
  const { t } = useTranslation('sales')
  const { status, labelKey } = resolveDisplayState(invoice)
  return <StatusBadge status={status} label={labelKey ? t(labelKey) : undefined} />
}
