import { useTranslation } from 'react-i18next'
import { resolveListSearch } from '@/api/data-table-query'
import { purchaseInvoiceDueFilter, purchaseInvoiceVendorFilter, type PurchaseInvoiceDueFilter } from '@/api/purchase-invoice-filters'
import { usePurchaseInvoiceSummary, type PurchaseInvoiceSummary } from '@/api/purchase-invoice-summary'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/format'
import { PurchaseBillSummaryBar, type PurchaseBillSummaryKey } from '@/pages/purchase-bills/PurchaseBillSummaryBar'

const TILES: readonly PurchaseBillSummaryKey[] = ['open', 'overdue', 'due_soon', 'skonto']

type Props = {
  query: DataTableQueryParams
  onSelectDue: (due: PurchaseInvoiceDueFilter | undefined) => void
  /** Only bills marked "do not pay" are listed (AUT-4911). */
  heldOnly: boolean
  onHeldOnlyChange: (heldOnly: boolean) => void
}

/** "Davon zurückgehalten": the held part of the open sum, and the filter for these bills in one tap (AUT-4911). */
function HeldSum({ held, active, onChange }: { held: PurchaseInvoiceSummary['held'] | undefined; active: boolean; onChange: (active: boolean) => void }) {
  const { t } = useTranslation('finance')
  if (!active && !held?.count) return null
  return (
    <Button
      type='button'
      size='sm'
      variant={active ? 'secondary' : 'outline'}
      aria-pressed={active}
      data-action-exempt='ui-state'
      data-testid='payables-held'
      className='mb-4 h-11 px-3 tabular-nums md:h-8'
      onClick={() => onChange(!active)}
    >
      {t('payables.held', { amount: held ? formatCurrency(Number(held.amount)) : '–', count: held?.count ?? 0 })}
    </Button>
  )
}

/**
 * Server sums above the payables list: a tile per due figure and, once anything narrows the list, the sum of the
 * matches. Nothing is added up here (AUT-2587).
 */
export function PayablesSummary({ query, onSelectDue, heldOnly, onHeldOnlyChange }: Props) {
  const { t } = useTranslation('finance')
  const vendorId = purchaseInvoiceVendorFilter(query)
  const search = resolveListSearch(query, ['vendor_invoice_number'])?.trim() || undefined
  const due = purchaseInvoiceDueFilter(query)
  const summary = usePurchaseInvoiceSummary({ vendorId, search })
  // "Pay this week" has a server sum but no tile.
  const active = due === 'pay_week' ? undefined : (due ?? 'open')
  const narrowed = Boolean(due || vendorId || search)
  // While another vendor or search loads, the kept sums belong to the previous one.
  // The held bills have their own sum; the due figures do not count them alone.
  const matches = heldOnly || summary.isPlaceholderData || summary.isError ? undefined : summary.data?.[due ?? 'open']
  return (
    <>
      <PurchaseBillSummaryBar
        tiles={TILES}
        summary={summary.data}
        isError={summary.isError}
        active={active}
        onSelect={(key) => onSelectDue(key === 'open' || key === active ? undefined : key)}
      />
      <HeldSum held={summary.isError ? undefined : summary.data?.held} active={heldOnly} onChange={onHeldOnlyChange} />
      {narrowed && matches && (
        <p className='mb-2 text-sm font-medium tabular-nums' role='status' data-testid='payables-matches'>
          {t('payables.matches', { count: matches.count, amount: formatCurrency(Number(matches.amount)) })}
        </p>
      )}
    </>
  )
}
