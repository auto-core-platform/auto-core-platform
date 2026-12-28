import { useTranslation } from 'react-i18next'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { REQUIRED_LABEL_CLASS } from '../ui/required-label'
import { Alert, AlertDescription } from '../ui/alert'
import { formatDate, formatNumber } from '@/lib/format'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import type { LastKnownOdometerResponse } from '@/api/workshop'
import type { OdometerWarning } from '@/features/workshop/odometer-plausibility'

const PROBLEM_KEYS = {
  negative: 'orderIntake.odometerNegative',
  too_large: 'orderIntake.odometerTooLarge',
  format: 'orderIntake.odometerInvalid',
} as const

function LastKnownLine({ last }: { last: LastKnownOdometerResponse }) {
  const { t } = useTranslation('workshop')
  if (last.odometer == null) return null
  const km = formatNumber(last.odometer)
  let text = t('orderIntake.lastKnownNoDate', { km })
  if (last.recordedAt) {
    const date = formatDate(last.recordedAt)
    text = last.orderNumber
      ? t('orderIntake.lastKnown', { km, date, source: last.orderNumber })
      : t('orderIntake.lastKnownManual', { km, date })
  }
  return <p className="text-xs text-muted-foreground" data-testid="odometer-last-known">{text}</p>
}

function PlausibilityAlert({ warning, confirmed }: { warning: OdometerWarning | null; confirmed: boolean }) {
  const { t } = useTranslation('workshop')
  if (!warning) return null
  return (
    <Alert role="alert">
      <AlertDescription>
        {t(warning === 'lower' ? 'orderIntake.odometerLower' : 'orderIntake.odometerJump')}
        {confirmed ? ` ${t('orderIntake.odometerConfirmed')}` : ''}
      </AlertDescription>
    </Alert>
  )
}

export function IntakeOdometerField({ value, onChange, last, warning, confirmed, id = 'order-intake-odometer', disabled, className, required = true }: {
  value: string
  onChange: (value: string) => void
  last: LastKnownOdometerResponse | undefined
  warning: OdometerWarning | null
  confirmed: boolean
  id?: string
  disabled?: boolean
  className?: string
  /** False for a planned order: the odometer is read when the car is accepted (AUT-2836). */
  required?: boolean
}) {
  const { t } = useTranslation('workshop')
  const parsed = parseOdometer(value)
  const invalid = !parsed.valid
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{t('orderIntake.odometerPlaceholder')}</Label>
      <Input
        id={id}
        disabled={disabled}
        className={className}
        aria-required={required}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {last ? <LastKnownLine last={last} /> : null}
      {invalid ? (
        <span id={`${id}-error`} className="text-destructive text-xs">
          {t(PROBLEM_KEYS[parsed.problem ?? 'format'])}
        </span>
      ) : null}
      <PlausibilityAlert warning={warning} confirmed={confirmed} />
    </div>
  )
}
