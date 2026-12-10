import type { UseFormRegister } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Alert, AlertDescription } from '../ui/alert'
import { formatDate, formatNumber } from '@/lib/format'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import type { LastKnownOdometerResponse } from '@/api/workshop'
import type { OdometerWarning } from '@/features/workshop/odometer-plausibility'
import type { CreateWorkshopOrderPayload } from '@/api/types'

type FormValues = Omit<CreateWorkshopOrderPayload, 'odometer'> & { odometer: string }

/** Whole km, grouping separators allowed ("87.450"); empty is required, anything else unparsable is invalid. */
function validateOdometer(raw: string): true | 'required' | 'invalid' {
  if (!String(raw).trim()) return 'required'
  return parseOdometer(String(raw)).value === undefined ? 'invalid' : true
}

function LastKnownLine({ last }: { last: LastKnownOdometerResponse }) {
  const { t } = useTranslation('workshop')
  if (last.odometer == null) return null
  const km = formatNumber(last.odometer)
  const text = last.recordedAt
    ? t('startService.lastKnown', { km, date: formatDate(last.recordedAt), source: last.orderNumber ?? '' })
    : t('startService.lastKnownNoDate', { km })
  return <p className="text-xs text-muted-foreground" data-testid="odometer-last-known">{text}</p>
}

export function OdometerField({ register, error, last, warning, confirmed }: {
  register: UseFormRegister<FormValues>
  error: string | undefined
  last: LastKnownOdometerResponse | undefined
  warning: OdometerWarning | null
  confirmed: boolean
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-2">
      <Label htmlFor="odometer">{t('startService.odometer')}</Label>
      <Input
        id="odometer"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'odometer-error' : undefined}
        {...register('odometer', { validate: validateOdometer })}
      />
      {last ? <LastKnownLine last={last} /> : null}
      {error ? (
        <span id="odometer-error" className="text-destructive text-xs">
          {t(error === 'invalid' ? 'startService.odometerInvalid' : 'startService.required')}
        </span>
      ) : null}
      {warning && !error ? (
        <Alert role="alert">
          <AlertDescription>
            {t(warning === 'lower' ? 'startService.odometerLower' : 'startService.odometerJump')}
            {confirmed ? ` ${t('startService.odometerConfirmed')}` : ''}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
