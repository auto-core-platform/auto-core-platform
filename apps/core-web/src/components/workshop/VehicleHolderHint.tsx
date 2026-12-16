import { useTranslation } from 'react-i18next'

import { useVehicleHolderMismatch } from '@/features/workshop/use-vehicle-holder-mismatch'

type VehicleHolderHintProps = { customerId?: string | null; vehicleId?: string | null }

/** AUT-2531: short, non-blocking note when the estimate customer is not the holder of the vehicle. */
export function VehicleHolderHint({ customerId, vehicleId }: VehicleHolderHintProps) {
  const { t } = useTranslation('workshop')
  if (!useVehicleHolderMismatch(customerId, vehicleId)) return null
  return (
    <p role="status" data-testid="vehicle-holder-hint" className="text-sm text-warning">
      {t('estimateQuote.notHolder')}
    </p>
  )
}
