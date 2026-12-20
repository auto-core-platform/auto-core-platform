import { useTranslation } from 'react-i18next'

import { formatInvoiceCustomerName } from '@/api/invoice-list'
import type { InvoiceListEntry } from '@/api/types'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { StatusBadge } from '@/components/status/StatusBadge'
import { InvoiceStatusBadge, isStatusImpliedByFilter, showInvoiceStatusBadge } from './InvoiceStatusBadge'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { formatCurrency, formatDateShort, formatInvoiceNumber } from '@/lib/format'
import { hasInvoiceBalance, isInvoicePartiallyPaid } from './invoice-balance-display'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { InvoiceOverdueBadge } from './InvoiceOverdueBadge'

export function InvoiceNumberCell({ invoice }: { invoice: InvoiceListEntry }) {
  const { t } = useTranslation(['sales', 'common'])
  if (isDataTablePendingRow(invoice)) {
    return <DataTablePendingIcon label={t('common:dataTable.loading.pendingRow')} />
  }
  return (
    <div className="whitespace-nowrap font-medium">
      {formatInvoiceNumber(invoice)}
    </div>
  )
}

export function InvoiceDateCell({ invoice }: { invoice: InvoiceListEntry }) {
  if (isDataTablePendingRow(invoice) || !invoice.date) return null
  return <div>{formatDateShort(invoice.date)}</div>
}

export function InvoiceDueDateCell({ invoice }: { invoice: InvoiceListEntry }) {
  if (isDataTablePendingRow(invoice) || !invoice.due_date) return null
  const overdue = getInvoiceOverdueDays(invoice) > 0
  return <div className={overdue ? 'font-medium text-destructive' : undefined}>{formatDateShort(invoice.due_date)}</div>
}

export function InvoiceSiteCell({ invoice }: { invoice: InvoiceListEntry }) {
  if (isDataTablePendingRow(invoice)) return null
  return <div className="whitespace-nowrap">{invoice.site?.name ?? ''}</div>
}

export function InvoiceCustomerCell({
  invoice,
  onDismiss,
  onEdit,
  showVehicle = true,
}: {
  invoice: InvoiceListEntry
  onDismiss: (localId: string) => void
  onEdit: (localId: string) => void
  /** False when the user hid the Fahrzeug column: the vehicle line under the customer follows that choice. */
  showVehicle?: boolean
}) {
  const { t } = useTranslation('common')
  const failure = (invoice as PendingCreateRow<InvoiceListEntry>).pendingFailure
  const customerName = formatInvoiceCustomerName(invoice)
  // Below 2xl the Fahrzeug column is hidden by CSS (no room at 1280px), so the vehicle shows under the customer; phone cards use it as subtitle.
  const vehicleLine = !showVehicle || isDataTablePendingRow(invoice) ? '' : Object.values(invoiceVehicleLabel(invoice)).filter(Boolean).join(' · ')
  return (
    <div className="md:max-w-[150px]">
      <div className="md:truncate" title={customerName}>{customerName}</div>
      {vehicleLine ? (
        <div className="text-xs text-muted-foreground md:truncate 2xl:hidden" title={vehicleLine} data-testid="invoice-customer-vehicle">
          {vehicleLine}
        </div>
      ) : null}
      {failure ? (
        <InteractionErrorMarker
          message={failure}
          action={{ label: t('dataTable.loading.edit'), onClick: () => onEdit(invoice.id) }}
          onDismiss={() => onDismiss(invoice.id)}
        />
      ) : null}
    </div>
  )
}

export function invoiceVehicleLabel(invoice: InvoiceListEntry): { plate: string; model: string } {
  const vehicle = invoice.vehicle
  return { plate: vehicle?.plate?.trim() ?? '', model: [vehicle?.make, vehicle?.model].filter(Boolean).join(' ') }
}

export function InvoiceVehicleCell({ invoice }: { invoice: InvoiceListEntry }) {
  const { plate, model } = invoiceVehicleLabel(invoice)
  if (isDataTablePendingRow(invoice) || (!plate && !model)) return null
  return (
    <div className="md:max-w-[150px]">
      {plate ? <div className="font-medium md:truncate" title={plate}>{plate}</div> : null}
      {model ? <div className="text-xs text-muted-foreground md:truncate" title={model}>{model}</div> : null}
    </div>
  )
}

export function InvoiceStatusCell({ invoice, filteredStatus }: { invoice: InvoiceListEntry; filteredStatus?: string }) {
  const { t } = useTranslation('sales')
  if (isDataTablePendingRow(invoice)) return null
  const showPrimaryStatus = !isStatusImpliedByFilter(invoice, filteredStatus) && showInvoiceStatusBadge(invoice)
  const showPartial = isInvoicePartiallyPaid(invoice)
  const showOverdue = getInvoiceOverdueDays(invoice) > 0
  if (!showPrimaryStatus && !showPartial && !showOverdue) return null
  if (!showPartial && !showOverdue) {
    return <InvoiceStatusBadge invoice={invoice} />
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:flex-col sm:items-start sm:gap-1">
      {showPrimaryStatus ? <InvoiceStatusBadge invoice={invoice} /> : null}
      {showPartial ? <StatusBadge status="PARTIAL" label={t('invoices.paymentState.partiallyPaid')} /> : null}
      <InvoiceOverdueBadge invoice={invoice} />
    </div>
  )
}

function InvoiceBalanceAmountCell({ invoice, field }: { invoice: InvoiceListEntry; field: 'paid_amount' | 'outstanding_amount' }) {
  const { t } = useTranslation('sales')
  if (isDataTablePendingRow(invoice)) return null
  if (!hasInvoiceBalance(invoice)) {
    return <div className="text-right text-muted-foreground">{t('shared.emDash')}</div>
  }
  return <div className="text-right tabular-nums">{formatCurrency(Number(invoice[field]))}</div>
}

export function InvoicePaidCell({ invoice }: { invoice: InvoiceListEntry }) {
  return <InvoiceBalanceAmountCell invoice={invoice} field="paid_amount" />
}

export function InvoiceOutstandingCell({ invoice }: { invoice: InvoiceListEntry }) {
  return <InvoiceBalanceAmountCell invoice={invoice} field="outstanding_amount" />
}

export function InvoiceTotalCell({ invoice }: { invoice: InvoiceListEntry }) {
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
