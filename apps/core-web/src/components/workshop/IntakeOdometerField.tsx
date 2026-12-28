import { useTranslation } from 'react-i18next'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { UnreadableCheckbox } from './UnreadableCheckbox'
import { REQUIRED_LABEL_CLASS } from '../ui/required-label'
import { Alert, AlertDescription } from '../ui/alert'
import { formatDate, formatNumber } from '@/lib/format'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import type { LastKnownOdometerResponse } from '@/api/workshop'
import type { OdometerWarning } from '@/features/workshop/odometer-plausibility'

const WARNING_KEYS = {
  lower: 'orderIntake.odometerLower',
  jump: 'orderIntake.odometerJump',
  zero: 'orderIntake.odometerZero',
} as const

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
        {t(WARNING_KEYS[warning])}
        {confirmed ? ` ${t('orderIntake.odometerConfirmed')}` : ''}
      </AlertDescription>
    </Alert>
  )
}

/** Why the typed text is not a reading; `id` is set only while it is not one. */
function OdometerProblem({ id, problem }: { id: string | undefined; problem: keyof typeof PROBLEM_KEYS | undefined }) {
  const { t } = useTranslation('workshop')
  if (!id) return null
  return (
    <span id={id} className="text-destructive text-xs">
      {t(PROBLEM_KEYS[problem ?? 'format'])}
    </span>
  )
}

export function IntakeOdometerField({ value, onChange, last, warning, confirmed, id = 'order-intake-odometer', disabled, className, required = true, unreadable = false, onUnreadableChange }: {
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
  /** AUT-3912: with a handler the field offers "not readable". */
  unreadable?: boolean
  onUnreadableChange?: (unreadable: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  const parsed = parseOdometer(value)
  const invalid = !parsed.valid
  // Ticked "not readable": nothing is asked for and nothing can be typed.
  const errorId = invalid ? `${id}-error` : undefined
  const needed = required && !unreadable
  const locked = disabled || unreadable
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={needed ? REQUIRED_LABEL_CLASS : undefined}>{t('orderIntake.odometerPlaceholder')}</Label>
      <Input
        id={id}
        disabled={locked}
        className={className}
        aria-required={needed}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={invalid}
        aria-describedby={errorId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {onUnreadableChange ? (
        <UnreadableCheckbox name="odometer" checked={unreadable} onChange={onUnreadableChange} disabled={disabled} />
      ) : null}
      {last ? <LastKnownLine last={last} /> : null}
      <OdometerProblem id={errorId} problem={parsed.problem} />
      <PlausibilityAlert warning={warning} confirmed={confirmed} />
    </div>
  )
}
