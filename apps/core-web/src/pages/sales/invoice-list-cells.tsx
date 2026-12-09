import { useTranslation } from 'react-i18next'

import { formatInvoiceCustomerName } from '@/api/invoice-list'
import type { Invoice } from '@/api/types'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { StatusBadge } from '@/components/status/StatusBadge'
import { InvoiceStatusBadge, isStatusImpliedByFilter } from './InvoiceStatusBadge'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { formatCurrency, formatDateShort, formatInvoiceNumber } from '@/lib/format'
import { hasInvoiceBalance, isInvoicePartiallyPaid } from './invoice-balance-display'

export function InvoiceNumberCell({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation(['sales', 'common'])
  if (isDataTablePendingRow(invoice)) {
    return <DataTablePendingIcon label={t('common:dataTable.loading.pendingRow')} />
  }
  return (
    <div className="font-medium">
      {formatInvoiceNumber(invoice)}
    </div>
  )
}

export function InvoiceDateCell({ invoice }: { invoice: Invoice }) {
  if (isDataTablePendingRow(invoice) || !invoice.date) return null
  return <div>{formatDateShort(invoice.date)}</div>
}

export function InvoiceCustomerCell({
  invoice,
  onDismiss,
}: {
  invoice: Invoice
  onDismiss: (localId: string) => void
}) {
  const failure = (invoice as PendingCreateRow<Invoice>).pendingFailure
  const customerName = formatInvoiceCustomerName(invoice)
  return (
    <div className="md:max-w-[150px]">
      <div className="md:truncate" title={customerName}>{customerName}</div>
      {failure ? <InteractionErrorMarker message={failure} onDismiss={() => onDismiss(invoice.id)} /> : null}
    </div>
  )
}

export function InvoiceStatusCell({ invoice, filteredStatus }: { invoice: Invoice; filteredStatus?: string }) {
  const { t } = useTranslation('sales')
  if (isDataTablePendingRow(invoice)) return null
  const showPrimaryStatus = !isStatusImpliedByFilter(invoice, filteredStatus)
  const showPartial = isInvoicePartiallyPaid(invoice)
  if (!showPrimaryStatus && !showPartial) return null
  if (!showPartial) {
    return <InvoiceStatusBadge invoice={invoice} />
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:flex-col sm:items-start sm:gap-1">
      {showPrimaryStatus ? <InvoiceStatusBadge invoice={invoice} /> : null}
      <StatusBadge status="PARTIAL" label={t('invoices.paymentState.partiallyPaid')} />
    </div>
  )
}

function InvoiceBalanceAmountCell({ invoice, field }: { invoice: Invoice; field: 'paid_amount' | 'outstanding_amount' }) {
  const { t } = useTranslation('sales')
  if (isDataTablePendingRow(invoice)) return null
  if (!hasInvoiceBalance(invoice)) {
    return <div className="text-right text-muted-foreground">{t('shared.emDash')}</div>
  }
  return <div className="text-right tabular-nums">{formatCurrency(Number(invoice[field]))}</div>
}

export function InvoicePaidCell({ invoice }: { invoice: Invoice }) {
  return <InvoiceBalanceAmountCell invoice={invoice} field="paid_amount" />
}

export function InvoiceOutstandingCell({ invoice }: { invoice: Invoice }) {
  return <InvoiceBalanceAmountCell invoice={invoice} field="outstanding_amount" />
}

export function InvoiceTotalCell({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  if (isDataTablePendingRow(invoice) || invoice.total_gross === '' || invoice.total_gross == null) return null
  const showMobileBalance = hasInvoiceBalance(invoice)
  return (
    <div className="text-right">
      <div className="font-medium tabular-nums">{formatCurrency(Number(invoice.total_gross))}</div>
      {showMobileBalance ? (
        <div className="text-xs text-muted-foreground tabular-nums sm:hidden">
          {t('invoices.list.balanceSummary', {
            paid: formatCurrency(Number(invoice.paid_amount)),
            outstanding: formatCurrency(Number(invoice.outstanding_amount)),
          })}
        </div>
      ) : null}
    </div>
  )
}
