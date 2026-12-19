import { useTranslation } from 'react-i18next'
import { VIN_LENGTH, normalizeVin } from './vehicle-vin'

/** VIN length counter; hidden while the field is empty (AUT-2629). */
export function VehicleVinCount({ value }: { value: string | null | undefined }) {
  const { t } = useTranslation('vehicles')
  const count = normalizeVin(value).length
  if (count === 0) return null
  return (
    <p className="text-xs text-muted-foreground" data-testid="vehicle-dialog-vin-count">
      {t('dialog.vinCount', { count, max: VIN_LENGTH })}
    </p>
  )
}
