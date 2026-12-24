import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemCustomerSummary, type LegacyOpenItemCustomerSummary } from '@/api/useLegacyOpenItems'
import { badgeVariants } from '@/components/ui/badge'
import { formatDateShort } from '@/lib/format'
import { canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'
import { cn, formatCurrency } from '@/lib/utils'

/** Red only while the customer owes money overdue; a credit or a zero balance with open items reads as "to offset". */
function badgeContent(t: TFunction<'customers'>, summary: LegacyOpenItemCustomerSummary) {
  const { overdue_count, debit_count, net_open_amount, currency } = summary
  const balance = Number(net_open_amount)
  if (balance < 0) {
    const amount = formatCurrency(-balance, currency)
    const label = debit_count > 0 ? t('detail.legacyCreditToOffset', { amount, count: debit_count }) : t('detail.legacyCredit', { amount })
    return { label, variant: 'secondary' as const }
  }
  if (balance === 0 && debit_count > 0) {
    return { label: t('detail.legacyBalancedToOffset', { count: debit_count }), variant: 'secondary' as const }
  }
  const amount = t('detail.legacyOpenItems', { amount: formatCurrency(net_open_amount, currency) })
  if (balance > 0 && overdue_count > 0) {
    return { label: `${amount} ${t('detail.legacyOpenItemsOverdue', { overdue: overdue_count })}`, variant: 'destructive' as const }
  }
  return { label: amount, variant: 'secondary' as const }
}

/** Net open amount of the legacy system for one customer, linking to the customer-filtered list; hidden without read access (they get OverdueInvoicesHint). */
export function LegacyOpenItemsBadge({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useLegacyOpenItemCustomerSummary(customerId, canReadLegacyOpenItems(access))
  if (!summary.data || summary.data.count === 0) {
    return null
  }
  const { count, overdue_count, as_of, mixed_as_of } = summary.data
  const values = { count, overdue: overdue_count, date: formatDateShort(as_of) }
  // With several balance dates (one per legal entity) the date is the oldest one and says so.
  const detail = mixed_as_of
    ? t('detail.legacyOpenItemsDetailMixed', values)
    : t('detail.legacyOpenItemsDetail', values)
  const { label, variant } = badgeContent(t, summary.data)
  const badge = (
    <Link
      to={`/finance/legacy-open-items?customerId=${encodeURIComponent(customerId)}`}
      title={detail}
      className={cn(badgeVariants({ variant }), 'min-h-11 max-w-full whitespace-normal')}
      data-testid='legacy-open-items-badge'
    >
      <span>{label}</span>
      <span className='sr-only' data-testid='legacy-open-items-badge-detail'>
        {detail}
      </span>
    </Link>
  )
  if (!mixed_as_of) return badge
  // Touch users see neither title nor screen reader text, so the oldest date gets its own line.
  return (
    <span className='inline-flex max-w-full flex-col items-start gap-1'>
      {badge}
      <span className='whitespace-nowrap text-xs' data-testid='legacy-open-items-badge-oldest'>
        {t('detail.legacyOpenItemsOldest', { date: values.date })}
      </span>
    </span>
  )
}
