import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemCustomerSummary } from '@/api/useLegacyOpenItems'
import { badgeVariants } from '@/components/ui/badge'
import { formatDateShort } from '@/lib/format'
import { canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'
import { cn, formatCurrency } from '@/lib/utils'

/** Net open amount of the legacy system for one customer, linking to the customer-filtered list; hidden without read access (they get OverdueInvoicesHint). */
export function LegacyOpenItemsBadge({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useLegacyOpenItemCustomerSummary(customerId, canReadLegacyOpenItems(access))
  if (!summary.data || summary.data.count === 0) {
    return null
  }
  const { count, overdue_count, as_of, net_open_amount, currency, mixed_as_of } = summary.data
  const values = { count, overdue: overdue_count, date: formatDateShort(as_of) }
  // With several balance dates (one per legal entity) the date is the oldest one and says so.
  const detail = mixed_as_of
    ? t('detail.legacyOpenItemsDetailMixed', values)
    : t('detail.legacyOpenItemsDetail', values)
  const amount = t('detail.legacyOpenItems', { amount: formatCurrency(net_open_amount, currency) })
  const badge = (
    <Link
      to={`/finance/legacy-open-items?customerId=${encodeURIComponent(customerId)}`}
      title={detail}
      className={cn(badgeVariants({ variant: overdue_count > 0 ? 'destructive' : 'secondary' }), 'min-h-11 max-w-full whitespace-nowrap')}
      data-testid='legacy-open-items-badge'
    >
      <span>
        {amount}
        {overdue_count > 0 ? ` ${t('detail.legacyOpenItemsOverdue', { overdue: overdue_count })}` : ''}
      </span>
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
