import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { LONG_BOOKING_DAYS } from './loaner-datetime'

/** Confirmation of an unusually long loan; the API refuses it without one. */
export function LoanerLongPeriodConfirm({ id, checked, onChange }: { id: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex items-center gap-3'>
      <Checkbox id={id} checked={checked} aria-required onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className='flex min-h-11 items-center text-sm text-warning'>
        {t('loaner.longPeriod.confirm', { days: LONG_BOOKING_DAYS })}
      </Label>
    </div>
  )
}
