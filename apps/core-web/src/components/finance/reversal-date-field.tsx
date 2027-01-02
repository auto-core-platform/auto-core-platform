import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { todayInputValue } from '@/lib/date-utils'

type Props = {
  value: string
  onChange: (value: string) => void
  /** Booking day of the payment (`YYYY-MM-DD`): the earliest day the reversal can be booked on. */
  minDate?: string
  /** The rule of the record, where it is not a payment. */
  hint?: string
}

/** Booking day of a reversal (AUT-4612): today unless an earlier day is picked. */
export function ReversalDateField({ value, onChange, minDate, hint }: Props) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Label htmlFor={id}>{t('settlement.reversalDate.label')}</Label>
        <InfoHint label={t('settlement.reversalDate.hintLabel')}>{hint ?? t('settlement.reversalDate.ruleHint')}</InfoHint>
      </div>
      <DateField id={id} value={value} onChange={onChange} minDate={minDate} maxDate={todayInputValue()} />
    </div>
  )
}
