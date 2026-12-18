import { useTranslation } from 'react-i18next'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { REQUIRED_LABEL_CLASS } from '../ui/required-label'
import { Alert, AlertDescription } from '../ui/alert'
import { formatDate, formatNumber } from '@/lib/format'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import type { LastKnownOdometerResponse } from '@/api/workshop'
import type { OdometerWarning } from '@/features/workshop/odometer-plausibility'

function LastKnownLine({ last }: { last: LastKnownOdometerResponse }) {
  const { t } = useTranslation('workshop')
  if (last.odometer == null) return null
  const km = formatNumber(last.odometer)
  const text = last.recordedAt
    ? t('orderIntake.lastKnown', { km, date: formatDate(last.recordedAt), source: last.orderNumber ?? '' })
    : t('orderIntake.lastKnownNoDate', { km })
  return <p className="text-xs text-muted-foreground" data-testid="odometer-last-known">{text}</p>
}

export function IntakeOdometerField({ value, onChange, last, warning, confirmed }: {
  value: string
  onChange: (value: string) => void
  last: LastKnownOdometerResponse | undefined
  warning: OdometerWarning | null
  confirmed: boolean
}) {
  const { t } = useTranslation('workshop')
  const parsed = parseOdometer(value)
  const invalid = !parsed.valid
  return (
    <div className="space-y-1.5">
      <Label htmlFor="order-intake-odometer" className={REQUIRED_LABEL_CLASS}>{t('orderIntake.odometerPlaceholder')}</Label>
      <Input
        id="order-intake-odometer"
        aria-required
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={invalid}
        aria-describedby={invalid ? 'order-intake-odometer-error' : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {last ? <LastKnownLine last={last} /> : null}
      {invalid ? (
        <span id="order-intake-odometer-error" className="text-destructive text-xs">
          {t(parsed.problem === 'negative' ? 'orderIntake.odometerNegative' : parsed.problem === 'too_large' ? 'orderIntake.odometerTooLarge' : 'orderIntake.odometerInvalid')}
        </span>
      ) : null}
      {warning ? (
        <Alert role="alert">
          <AlertDescription>
            {t(warning === 'lower' ? 'orderIntake.odometerLower' : 'orderIntake.odometerJump')}
            {confirmed ? ` ${t('orderIntake.odometerConfirmed')}` : ''}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
