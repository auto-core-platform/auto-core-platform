import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { BookingLock } from '@/api/usePostingLock'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { todayInputValue } from '@/lib/date-utils'

type Props = {
  value: string
  onChange: (value: string) => void
  /** Booking day of the payment (`YYYY-MM-DD`): the earliest day the reversal can be booked on. */
  minDate?: string
  /** Days closed for this person in the company of the payment. */
  lock: BookingLock | undefined
}

/** Booking day of a reversal (AUT-4612): today unless an earlier day is picked. */
export function ReversalDateField({ value, onChange, minDate, lock }: Props) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Label htmlFor={id}>{t('settlement.reversalDate.label')}</Label>
        <InfoHint label={t('settlement.reversalDate.hintLabel')}>{t('settlement.reversalDate.ruleHint')}</InfoHint>
      </div>
      <BookingDateField id={id} value={value} onChange={onChange} minDate={minDate} lock={lock} maxDate={todayInputValue()} />
    </div>
  )
}
