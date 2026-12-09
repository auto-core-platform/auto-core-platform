import { useTranslation } from 'react-i18next'

import type { Invoice } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'

type InvoiceStatusFields = Pick<Invoice, 'status' | 'paid_amount' | 'outstanding_amount'>

/** Issued invoices (FINALIZED from sales orders, ISSUED from the workshop) are the same state for the reader. */
function isIssued(status: string): boolean {
  return status === 'FINALIZED' || status === 'ISSUED'
}

/** Display state of an issued invoice from its payment balance; other statuses keep their own label. */
type DisplayState = { status: string; labelKey?: 'invoices.paymentState.open' | 'invoices.paymentState.credited' }

function resolveDisplayState(invoice: InvoiceStatusFields): DisplayState {
  if (!isIssued(invoice.status)) return { status: invoice.status }
  const settled = invoice.outstanding_amount != null && Number(invoice.outstanding_amount) <= 0
  if (!settled) return { status: 'OPEN', labelKey: 'invoices.paymentState.open' }
  if (Number(invoice.paid_amount) > 0) return { status: 'PAID' }
  return { status: 'CREDITED', labelKey: 'invoices.paymentState.credited' }
}

/** Label for a raw invoice status filter value (chips): issued statuses read "Offen" like the rows. */
export function useInvoiceFilterLabel(): (status: string) => string | undefined {
  const { t } = useTranslation('sales')
  return (status) => (isIssued(status) ? t('invoices.paymentState.open') : undefined)
}

export function InvoiceStatusBadge({ invoice }: { invoice: InvoiceStatusFields }) {
  const { t } = useTranslation('sales')
  const { status, labelKey } = resolveDisplayState(invoice)
  return <StatusBadge status={status} label={labelKey ? t(labelKey) : undefined} />
}
