import { useTranslation } from 'react-i18next'
import type { SupplierReturn } from '@/api/supplier-returns'
import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/format'

/** The hint before the supplier's return window closes. */
export function DeadlineBadge({ record }: { record: SupplierReturn }) {
  const { t } = useTranslation('finance')
  if (!record.returnDeadline || record.deadlineState === 'NONE') return null
  const urgent = record.deadlineState !== 'OK'
  return (
    <Badge variant={urgent ? 'destructive' : 'outline'} data-testid='return-deadline'>
      {t(`supplierReturns.deadline.${record.deadlineState}`, { date: formatDate(record.returnDeadline) })}
    </Badge>
  )
}
