import { useTranslation } from 'react-i18next'

import { NewEstimateAddVehicle } from '@/components/workshop/NewEstimateAddVehicle'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { LookupVehicle } from '@/lib/vehicle-lookup'

type NewEstimateVehicleSelectProps = {
  customerId: string
  vehicles: LookupVehicle[]
  value: string
  onChange: (vehicleId: string) => void
}

export function NewEstimateVehicleSelect({ customerId, vehicles, value, onChange }: NewEstimateVehicleSelectProps) {
  const { t } = useTranslation('workshop')
  const hasCustomer = customerId !== ''
  const placeholder = !hasCustomer
    ? t('estimateQuote.vehicleNeedsCustomer')
    : vehicles.length === 0
      ? t('estimateQuote.vehicleNone')
      : t('estimateQuote.vehiclePick')

  return (
    <div className="space-y-1.5">
      <Label htmlFor="new-estimate-vehicle">{t('estimateQuote.vehicle')}</Label>
      <Select value={value} onValueChange={onChange} disabled={!hasCustomer || vehicles.length === 0}>
        <SelectTrigger id="new-estimate-vehicle" className="max-sm:min-h-11">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {vehicles.map((vehicle) => (
            <SelectItem key={vehicle.id} value={vehicle.id}>
              {[vehicle.plate, formatVehicleLabel(vehicle)].filter(Boolean).join(' · ')}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hasCustomer && vehicles.length === 0 ? <NewEstimateAddVehicle customerId={customerId} onCreated={onChange} /> : null}
    </div>
  )
}
