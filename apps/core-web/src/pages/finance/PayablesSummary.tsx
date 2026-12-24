import { useTranslation } from 'react-i18next'
import { resolveListSearch } from '@/api/data-table-query'
import { purchaseInvoiceDueFilter, purchaseInvoiceVendorFilter, type PurchaseInvoiceDueFilter } from '@/api/purchase-invoice-filters'
import { usePurchaseInvoiceSummary } from '@/api/purchase-invoice-summary'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { formatCurrency } from '@/lib/format'
import { PurchaseBillSummaryBar, type PurchaseBillSummaryKey } from '@/pages/purchase-bills/PurchaseBillSummaryBar'

const TILES: readonly PurchaseBillSummaryKey[] = ['open', 'overdue', 'due_soon', 'skonto']

type Props = {
  query: DataTableQueryParams
  onSelectDue: (due: PurchaseInvoiceDueFilter | undefined) => void
}

/**
 * Server sums above the payables list: a tile per due figure and, once anything narrows the list, the sum of the
 * matches. Nothing is added up here (AUT-2587).
 */
export function PayablesSummary({ query, onSelectDue }: Props) {
  const { t } = useTranslation('finance')
  const vendorId = purchaseInvoiceVendorFilter(query)
  const search = resolveListSearch(query, ['vendor_invoice_number'])?.trim() || undefined
  const due = purchaseInvoiceDueFilter(query)
  const summary = usePurchaseInvoiceSummary({ vendorId, search })
  // "Pay this week" has a server sum but no tile.
  const active = due === 'pay_week' ? undefined : (due ?? 'open')
  const narrowed = Boolean(due || vendorId || search)
  // While another vendor or search loads, the kept sums belong to the previous one.
  const matches = summary.isPlaceholderData || summary.isError ? undefined : summary.data?.[due ?? 'open']
  return (
    <>
      <PurchaseBillSummaryBar
        tiles={TILES}
        summary={summary.data}
        isError={summary.isError}
        active={active}
        onSelect={(key) => onSelectDue(key === 'open' || key === active ? undefined : key)}
      />
      {narrowed && matches && (
        <p className='mb-2 text-sm font-medium tabular-nums' role='status' data-testid='payables-matches'>
          {t('payables.matches', { count: matches.count, amount: formatCurrency(Number(matches.amount)) })}
        </p>
      )}
    </>
  )
}
