import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemCustomerSummary } from '@/api/useLegacyOpenItems'
import { Badge } from '@/components/ui/badge'
import { canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'
import { formatCurrency } from '@/lib/utils'

/** Net open amount of the legacy system for one customer; hidden when there is none or the member may not read it. */
export function LegacyOpenItemsBadge({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useLegacyOpenItemCustomerSummary(customerId, canReadLegacyOpenItems(access))
  if (!summary.data || summary.data.count === 0) {
    return null
  }
  return (
    <Badge variant={summary.data.overdue_count > 0 ? 'destructive' : 'secondary'} data-testid='legacy-open-items-badge'>
      {t('detail.legacyOpenItems', { amount: formatCurrency(summary.data.net_open_amount, summary.data.currency) })}
    </Badge>
  )
}
