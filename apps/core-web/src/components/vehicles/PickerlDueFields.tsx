import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { pickerlYearOptions } from './pickerl-form-validation'

const MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1))

type PickerlDueFieldsProps = {
  inspectedOn: string
  dueYear: string
  dueMonth: string
  yearError?: string
  monthError?: string
  onYearChange: (value: string) => void
  onMonthChange: (value: string) => void
}

/** Plaque due year and month as choices, so no free number can be typed or scrolled to an invalid value. */
export function PickerlDueFields({
  inspectedOn,
  dueYear,
  dueMonth,
  yearError,
  monthError,
  onYearChange,
  onMonthChange,
}: PickerlDueFieldsProps) {
  const { t } = useTranslation(['vehicles', 'common'])
  return (
    <div className='grid grid-cols-2 gap-3'>
      <div className='grid content-start gap-2'>
        <Label htmlFor='pickerl-due-year'>{t('vehicles:recordPickerlDialog.dueYear')}</Label>
        <Select value={dueYear} onValueChange={onYearChange}>
          <SelectTrigger
            className='aria-invalid:border-destructive'
            id='pickerl-due-year'
            aria-invalid={yearError ? true : undefined}
            aria-describedby={yearError ? 'pickerl-due-year-error' : undefined}
          >
            <SelectValue placeholder={t('vehicles:recordPickerlDialog.dueYearPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {pickerlYearOptions(inspectedOn, dueYear).map((year) => (
              <SelectItem key={year} value={year}>{year}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {yearError && <p id='pickerl-due-year-error' role='alert' className='text-sm text-destructive'>{yearError}</p>}
      </div>
      <div className='grid content-start gap-2'>
        <Label htmlFor='pickerl-due-month'>{t('vehicles:recordPickerlDialog.dueMonth')}</Label>
        <Select value={dueMonth} onValueChange={onMonthChange}>
          <SelectTrigger
            className='aria-invalid:border-destructive'
            id='pickerl-due-month'
            aria-invalid={monthError ? true : undefined}
            aria-describedby={monthError ? 'pickerl-due-month-error' : undefined}
          >
            <SelectValue placeholder={t('vehicles:recordPickerlDialog.dueMonthPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {MONTHS.map((month) => (
              <SelectItem key={month} value={month}>{t(`common:months.${month}`, { defaultValue: '' })}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {monthError && <p id='pickerl-due-month-error' role='alert' className='text-sm text-destructive'>{monthError}</p>}
      </div>
    </div>
  )
}

type PickerlInspectedOnFieldProps = {
  value: string
  error?: string
  onChange: (value: string) => void
}

/** Inspection date with its field error (empty or future date). */
export function PickerlInspectedOnField({ value, error, onChange }: PickerlInspectedOnFieldProps) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='grid gap-2'>
      <Label htmlFor='pickerl-inspected-on'>{t('recordPickerlDialog.inspectedOn')}</Label>
      <DateField
        id='pickerl-inspected-on'
        value={value}
        onChange={onChange}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'pickerl-inspected-on-error' : undefined}
      />
      {error && <p id='pickerl-inspected-on-error' role='alert' className='text-sm text-destructive'>{error}</p>}
    </div>
  )
}
