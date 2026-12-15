import type { TFunction } from 'i18next'

import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'

/** Start/end fields shared by the booking dialog and the edit form: the end follows the start and never precedes it. */
export function LeaveDateRangeFields({
  idPrefix,
  startOn,
  minStartOn,
  endOn,
  invalid,
  onStartChange,
  onEndChange,
  t,
}: {
  idPrefix: string
  startOn: string
  minStartOn?: string
  endOn: string
  invalid: boolean
  onStartChange: (value: string) => void
  onEndChange: (value: string) => void
  t: TFunction<'hr'>
}) {
  const errorId = `${idPrefix}-end-error`
  return (
    <div className='grid gap-4 sm:grid-cols-2'>
      <div className='space-y-2'>
        <Label htmlFor={`${idPrefix}-start`}>{t('leave.bookingSheet.start')}</Label>
        <DateField id={`${idPrefix}-start`} minDate={minStartOn} value={startOn} onChange={onStartChange} required />
      </div>
      <div className='space-y-2'>
        <Label htmlFor={`${idPrefix}-end`}>{t('leave.bookingSheet.end')}</Label>
        <DateField
          id={`${idPrefix}-end`}
          minDate={startOn || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          value={endOn}
          onChange={onEndChange}
          required
        />
        {invalid ? (
          <p id={errorId} role='alert' className='text-sm text-destructive'>
            {t('leave.bookingSheet.endBeforeStart')}
          </p>
        ) : null}
      </div>
    </div>
  )
}
