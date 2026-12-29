import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoanerRateHint } from './loaner-rate-hint'
import type { useLoanerBookingRate } from './use-loaner-booking-rate'

/** Agreed daily rate of the booking; 0 makes the loan free and asks for the reason. */
export function LoanerBookingRateField({ rate }: { rate: ReturnType<typeof useLoanerBookingRate> }) {
  const { t } = useTranslation('workshop')
  const { state } = rate
  if (!state) return null
  const invalid = state.problem === 'badRate'
  return (
    <div className='space-y-3'>
      <div className='space-y-2'>
        <Label htmlFor='booking-daily-rate'>{t('loaner.cost.dailyRate')}</Label>
        <Input
          id='booking-daily-rate'
          inputMode='decimal'
          className='h-11'
          value={state.text}
          placeholder={t('loaner.cost.noRate')}
          aria-invalid={invalid}
          aria-describedby='booking-daily-rate-hint'
          onChange={(event) => rate.setText(event.target.value)}
        />
        <p id='booking-daily-rate-hint' className={invalid ? 'text-sm text-destructive' : 'text-xs text-muted-foreground'}>
          {invalid ? t('loaner.toast.rateInvalid') : t('loaner.bookingForm.freeHint')}
        </p>
        <LoanerRateHint entered={state.text} stored={rate.storedCents} />
      </div>
      {state.free ? (
        <div className='space-y-2'>
          <Label htmlFor='booking-rate-reason'>{t('loaner.bookingForm.rateReason')}</Label>
          <Input
            id='booking-rate-reason'
            className='h-11'
            maxLength={500}
            aria-required
            value={state.reason}
            onChange={(event) => rate.setReason(event.target.value)}
          />
        </div>
      ) : null}
    </div>
  )
}
