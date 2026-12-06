import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useCustomerReceivablesSummary } from '@/api/receivables'
import { Badge } from '@/components/ui/badge'
import { canReadReceivables } from '@/lib/receivables-access'
import { formatCurrency } from '@/lib/utils'

/** "Offen x € / davon überfällig y €" of one customer; the figures are the summary endpoint's. Hidden without open items or the permission. */
export function ReceivablesBadge({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useCustomerReceivablesSummary(customerId, canReadReceivables(access))
  if (!summary.data || summary.data.invoiceCount === 0) return null
  const overdue = Number(summary.data.totalOverdue)
  return (
    <Badge variant={overdue > 0 ? 'destructive' : 'secondary'} data-testid='receivables-badge'>
      {overdue > 0
        ? t('detail.receivablesBadge', {
            open: formatCurrency(Number(summary.data.totalOutstanding)),
            overdue: formatCurrency(overdue),
          })
        : t('detail.receivablesBadgeOpen', { open: formatCurrency(Number(summary.data.totalOutstanding)) })}
    </Badge>
  )
}
