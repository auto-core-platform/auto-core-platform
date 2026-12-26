import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { formatCurrency } from '@/lib/utils'
import type { TaskLineItem } from './TaskLineItemEditor'

/** Reason, account and gross amount under a deduction line. */
export function DeductionLineDetails({ item }: { item: TaskLineItem }) {
  const { t } = useTranslation('workshop')
  if (!item.deductionReason) return null
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <Badge variant="outline" className="text-xs">{t('deduction.badge')}</Badge>
      <p className="break-words">{t('deduction.reasonValue', { reason: item.deductionReason })}</p>
      {item.revenueAccountName ? (
        <p className="break-words">{t('deduction.accountValue', { account: item.revenueAccountName })}</p>
      ) : null}
      {item.grossUnitPrice != null ? (
        <p>{t('deduction.grossValue', { amount: formatCurrency(item.grossUnitPrice * item.qty) })}</p>
      ) : null}
    </div>
  )
}
