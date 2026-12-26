import { useTranslation } from 'react-i18next'
import { useVehicleArrivalState } from '@/api/vehicle-arrival'
import { Badge } from '@/components/ui/badge'

export function NotDeliverableBadge() {
  const { t } = useTranslation('vehicleStock')
  return <Badge variant="destructive">{t('arrival.notDeliverable')}</Badge>
}

/** The mark of a car with open findings, for pages that only know the vehicle id (sale, detail). */
export function ArrivalBlockedMark({ vehicleId }: { vehicleId: string }) {
  const { data } = useVehicleArrivalState(vehicleId)
  return data?.delivery_blocked ? <NotDeliverableBadge /> : null
}
