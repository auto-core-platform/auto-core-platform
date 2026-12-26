import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { VehicleOrderRow } from '@/api/vehicle-orders'

export function VehicleOrderBadges({ order }: { order: Pick<VehicleOrderRow, 'status' | 'overdue' | 'at_risk'> }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <span className="inline-flex flex-wrap items-center gap-1 max-sm:max-w-44 max-sm:justify-end">
      <StatusBadge status={order.status} label={t(`orders.status.${order.status}`)} />
      {order.overdue.map((kind) => (
        <Badge key={kind} variant="destructive">
          {t(`orders.overdue.${kind}`)}
        </Badge>
      ))}
      {order.at_risk ? <Badge variant="outline">{t('orders.atRisk')}</Badge> : null}
    </span>
  )
}
