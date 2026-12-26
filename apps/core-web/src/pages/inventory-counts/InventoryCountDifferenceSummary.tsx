import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { InventoryCountLine } from '@/api/inventory-counts'
import { formatCurrency } from '@/lib/format'
import { differenceTotals } from './inventory-count-logic'

/** Currency with an explicit plus for gains, so surplus and shortage read at a glance. */
export function formatSignedCurrency(value: number | string): string {
  const amount = Number(value)
  return amount > 0 ? `+${formatCurrency(amount)}` : formatCurrency(amount)
}

function Figure({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  )
}

/** Surplus, shortage and balance apart (the balance alone hides +800 / −800), plus how many lines differ and how many are uncounted. Money only with `stock.cost.read`. */
export function InventoryCountDifferenceSummary({ lines }: { lines: readonly InventoryCountLine[] }) {
  const { t } = useTranslation('inventory')
  const totals = differenceTotals(lines)
  const showValues = can(useAccess(), 'stock.cost.read')
  return (
    <dl className={`grid grid-cols-2 gap-3 rounded-md border border-border p-3 ${showValues ? 'sm:grid-cols-5' : ''}`} data-testid="inventory-count-difference-summary">
      {showValues ? (
        <>
          <Figure label={t('inventoryCounts.summary.surplus')} value={formatSignedCurrency(totals.surplusValue)} testId="inventory-count-summary-surplus" />
          <Figure label={t('inventoryCounts.summary.shortage')} value={formatSignedCurrency(totals.shortageValue)} testId="inventory-count-summary-shortage" />
          <Figure label={t('inventoryCounts.summary.balance')} value={formatSignedCurrency(totals.balance)} testId="inventory-count-summary-balance" />
        </>
      ) : null}
      <Figure label={t('inventoryCounts.summary.differences')} value={String(totals.differenceCount)} testId="inventory-count-summary-differences" />
      <Figure label={t('inventoryCounts.summary.uncounted')} value={String(totals.uncounted)} testId="inventory-count-summary-uncounted" />
    </dl>
  )
}
