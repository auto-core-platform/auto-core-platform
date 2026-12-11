import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatDate, formatNumber } from '@/lib/format'
import { LoanerNumberField } from './LoanerProtocolFields'
import type { LoanerProtocolErrors } from './loaner-protocol-validation'
import type { LoanerHandOverOdometer } from './use-loaner-handover-odometer'

/** Hand-over km field with the last known reading, the big-jump confirmation and the field error. */
export function LoanerHandOverOdometerField({ odometer, error }: {
  odometer: LoanerHandOverOdometer
  error?: LoanerProtocolErrors['odometer']
}) {
  const { t } = useTranslation('workshop')
  const { last } = odometer
  const lastKm = last?.odometer == null ? null : formatNumber(last.odometer)
  return (
    <div className='space-y-2'>
      <LoanerNumberField
        id='handover-odometer'
        label={t('loaner.odometer')}
        value={odometer.value}
        error={error}
        min={last?.odometer ?? undefined}
        onChange={odometer.setValue}
      />
      {lastKm ? (
        <p className='text-sm text-muted-foreground' data-testid='handover-odometer-last'>
          {last?.recordedAt
            ? t('loaner.odometerLastOn', { km: lastKm, date: formatDate(last.recordedAt) })
            : t('loaner.odometerLast', { km: lastKm })}
        </p>
      ) : null}
      {odometer.jump ? (
        <Alert role='status'>
          <AlertDescription className='flex items-center gap-3'>
            <Checkbox
              id='handover-odometer-jump'
              checked={odometer.jumpConfirmed}
              onCheckedChange={(checked) => odometer.setJumpConfirmed(checked === true)}
            />
            <Label htmlFor='handover-odometer-jump' className='min-h-11 flex items-center text-sm'>
              {t('loaner.odometerJumpConfirm')}
            </Label>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
