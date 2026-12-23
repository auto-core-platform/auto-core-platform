import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useCustomerReceivablesSummary } from '@/api/receivables'
import { badgeVariants } from '@/components/ui/badge'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canReadReceivables } from '@/lib/receivables-access'
import { withReceivablesFilter } from '@/lib/receivables-filter'
import { cn, formatCurrency } from '@/lib/utils'

/** "Offen x € / davon überfällig y €" of one customer, linking to their open items; the figures are the summary endpoint's. Hidden without open items or the permission. */
export function ReceivablesBadge({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useCustomerReceivablesSummary(customerId, canReadReceivables(access))
  if (!summary.data || summary.data.invoiceCount === 0) return null
  const overdue = Number(summary.data.totalOverdue)
  const open = formatCurrency(Number(summary.data.totalOutstanding))
  const amounts =
    overdue > 0
      ? t('detail.receivablesBadge', { open, overdue: formatCurrency(overdue) })
      : t('detail.receivablesBadgeOpen', { open })
  return (
    <Link
      to={`${APP_ROUTE_PATHS.receivables}?${withReceivablesFilter(new URLSearchParams(), { customerId })}`}
      aria-label={t('detail.receivablesBadgeLink', { amounts })}
      className={cn(badgeVariants({ variant: overdue > 0 ? 'destructive' : 'secondary' }), 'min-h-11 max-w-full')}
      data-testid='receivables-badge'
    >
      {amounts}
    </Link>
  )
}
