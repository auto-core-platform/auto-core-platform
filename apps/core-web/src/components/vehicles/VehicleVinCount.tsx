import { useTranslation } from 'react-i18next'
import { VIN_LENGTH, isShortVin, normalizeVin } from './vehicle-vin'

/** VIN length counter and the hint for a short chassis number (AUT-3647); hidden while the field is empty (AUT-2629). */
export function VehicleVinCount({ value, year }: { value: string | null | undefined; year: string }) {
  const { t } = useTranslation('vehicles')
  const count = normalizeVin(value).length
  if (count === 0) return null
  return (
    <>
      <p className="text-xs text-muted-foreground" data-testid="vehicle-dialog-vin-count">
        {t('dialog.vinCount', { count, max: VIN_LENGTH })}
      </p>
      {isShortVin(value, year) && (
        <p className="text-xs font-medium" data-testid="vehicle-dialog-vin-short">
          {t('dialog.vinShort')}
        </p>
      )}
    </>
  )
}
