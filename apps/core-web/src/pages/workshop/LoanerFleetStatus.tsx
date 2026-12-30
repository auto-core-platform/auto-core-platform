import { useTranslation } from 'react-i18next'
import type { LoanerVehicle } from '@/api/loaner-vehicles'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/status/StatusBadge'

/** Vehicle status; a car with an open order is never shown as available, the order is named instead. */
export function LoanerFleetStatus({ status, orderNumber }: { status: LoanerVehicle['status']; orderNumber?: string }) {
  const { t } = useTranslation('workshop')
  if (!orderNumber) return <StatusBadge status={status} />
  return (
    <span className='inline-flex flex-wrap items-center gap-1'>
      {status === 'AVAILABLE' ? null : <StatusBadge status={status} />}
      <Badge variant='secondary'>{t('loaner.availability.openOrder', { orderNumber })}</Badge>
    </span>
  )
}
