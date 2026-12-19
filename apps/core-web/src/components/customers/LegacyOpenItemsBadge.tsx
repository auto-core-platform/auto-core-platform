import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemCustomerSummary, useLegacyOpenItemOverdueFlag } from '@/api/useLegacyOpenItems'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { formatDateShort } from '@/lib/format'
import { canReadLegacyOpenItems, canSeeLegacyOverdueFlag } from '@/lib/legacy-open-items-access'
import { cn, formatCurrency } from '@/lib/utils'

/** Net open amount of the legacy system for one customer, linking to the customer-filtered list; roles without read access only get an amount-free overdue hint. */
export function LegacyOpenItemsBadge({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useLegacyOpenItemCustomerSummary(customerId, canReadLegacyOpenItems(access))
  const flag = useLegacyOpenItemOverdueFlag(customerId, canSeeLegacyOverdueFlag(access))
  if (flag.data?.has_overdue) {
    return (
      <Badge variant='destructive' data-testid='legacy-overdue-flag'>
        {t('detail.legacyOverdueFlag')}
      </Badge>
    )
  }
  if (!summary.data || summary.data.count === 0) {
    return null
  }
  const { count, overdue_count, as_of, net_open_amount, currency } = summary.data
  const detail = t('detail.legacyOpenItemsDetail', { count, overdue: overdue_count, date: formatDateShort(as_of) })
  const amount = t('detail.legacyOpenItems', { amount: formatCurrency(net_open_amount, currency) })
  return (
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
}
