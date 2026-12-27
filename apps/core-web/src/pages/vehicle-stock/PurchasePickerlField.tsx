import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useVehicleInspectionRecords } from '@/api/vehicle-inspection-records'
import { Input } from '@/components/ui/input'
import { autoPickerlInput, formatPickerlMonth, isInvalidPickerlInput } from '@/features/vehicle-stock/pickerl-month'

/** The month the vehicle record already holds for a known car, so it is not typed (or stored) a second time. */
function RecordedPickerlHint({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const { data } = useVehicleInspectionRecords(vehicleId)
  const latest = data?.[0]
  if (!latest) return null
  const month = `${latest.plaketten_valid_until_year}-${String(latest.plaketten_valid_until_month).padStart(2, '0')}`
  return (
    <span className="block text-xs text-muted-foreground">
      {t('purchase.pickerl.onRecord', { month: formatPickerlMonth(month) })}
    </span>
  )
}

export function PurchasePickerlField({
  value,
  disabled,
  knownVehicleId,
  onChange,
}: {
  value: string
  disabled: boolean
  knownVehicleId?: string | null
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const [left, setLeft] = useState(false)
  const invalid = left && isInvalidPickerlInput(value)
  return (
    <div className="space-y-1 text-sm">
      <label className="block space-y-1">
        <span className="text-muted-foreground">{t('purchase.pickerl.label')}</span>
        <Input
          disabled={disabled}
          className="max-sm:min-h-11"
          inputMode="numeric"
          placeholder={t('purchase.pickerl.placeholder')}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'purchase-pickerl-invalid' : undefined}
          value={value}
          onChange={(event) => onChange(autoPickerlInput(event.target.value, value))}
          onBlur={() => setLeft(true)}
        />
      </label>
      {invalid ? (
        <span id="purchase-pickerl-invalid" role="alert" className="block text-destructive">
          {t('purchase.pickerl.invalid')}
        </span>
      ) : null}
      {knownVehicleId ? <RecordedPickerlHint vehicleId={knownVehicleId} /> : null}
    </div>
  )
}
