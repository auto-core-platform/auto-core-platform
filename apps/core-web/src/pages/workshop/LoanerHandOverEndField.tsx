import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateTime } from '@/lib/format/display'
import { LoanerLongPeriodConfirm } from './LoanerLongPeriodConfirm'
import type { LoanerHandOverEnd } from './use-loaner-hand-over-end'

/** New return date of a late hand-over, filled with a proposal. */
export function LoanerHandOverEndField({ end }: { end: LoanerHandOverEnd }) {
  const { t } = useTranslation('workshop')
  if (!end.late) return null
  return (
    <div className='space-y-2' data-testid='handover-new-end'>
      <Label htmlFor='handover-planned-to'>{t('loaner.handOverEnd.label')}</Label>
      <p id='handover-planned-to-hint' className='text-sm text-warning'>
        {t('loaner.handOverEnd.passed', { date: formatDateTime(end.previousEnd) })}
      </p>
      <Input
        id='handover-planned-to'
        type='datetime-local'
        className='h-11'
        min={end.min}
        value={end.value}
        aria-required
        aria-invalid={end.invalid}
        aria-describedby={end.invalid ? 'handover-planned-to-error' : 'handover-planned-to-hint'}
        onChange={(event) => end.setValue(event.target.value)}
      />
      {end.invalid ? (
        <p id='handover-planned-to-error' role='alert' className='text-sm text-destructive'>
          {t('loaner.period.endInPast')}
        </p>
      ) : null}
      {end.needsConfirm ? (
        <LoanerLongPeriodConfirm id='handover-long-period' checked={end.confirmed} onChange={end.setConfirmed} error={end.unconfirmed} />
      ) : null}
    </div>
  )
}
