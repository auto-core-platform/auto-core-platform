import { Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { hasEngine, isVehicleType, powertrainOf } from './vehicle-technical'

type Props = { vehicle: { vehicle_type?: string | null; fuel_type?: string | null } }

/** Marks what is not a normal car: truck, motorcycle, trailer, and electric or hybrid drive (high voltage). */
export function VehicleKindBadges({ vehicle }: Props) {
  const { t } = useTranslation('common')
  const type = isVehicleType(vehicle.vehicle_type) && vehicle.vehicle_type !== 'CAR' ? vehicle.vehicle_type : null
  const powertrain = hasEngine(vehicle.vehicle_type) ? powertrainOf(vehicle.fuel_type) : null
  if (!type && !powertrain) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-1 align-middle" data-testid="vehicle-kind-badges" data-csv-skip>
      {type ? <Badge variant="outline">{t(`vehicleType.${type}`)}</Badge> : null}
      {powertrain ? (
        <Badge variant="secondary" className="gap-1">
          <Zap className="h-3 w-3" aria-hidden />
          {t(`powertrain.${powertrain}`)}
        </Badge>
      ) : null}
    </span>
  )
}
