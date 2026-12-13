import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { LOANER_FUEL_STEPS } from './loaner-fuel-steps'

type Props = {
  id: string
  value: string
  error?: 'fuelRequired' | 'fuelRange'
  onChange: (value: string) => void
}

/** Fuel level as tap targets in eighths (no keyboard); the value stays integer percent. */
export function LoanerFuelField({ id, value, error, onChange }: Props) {
  const { t } = useTranslation('workshop')
  const errorId = `${id}-error`
  const selected = LOANER_FUEL_STEPS.find((step) => String(step.percent) === value)
  return (
    <div className='space-y-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <Label id={`${id}-label`}>{t('loaner.fuel')}</Label>
        {value !== '' ? <span className='text-sm text-muted-foreground'>{value} %</span> : null}
      </div>
      <ToggleGroup
        id={id}
        type='single'
        variant='outline'
        value={selected ? String(selected.percent) : ''}
        onValueChange={(next) => next && onChange(next)}
        aria-labelledby={`${id}-label`}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        className='grid grid-cols-3 gap-2 sm:grid-cols-9 sm:gap-1'
      >
        {LOANER_FUEL_STEPS.map((step) => (
          <ToggleGroupItem
            key={step.percent}
            value={String(step.percent)}
            aria-label={t(`loaner.fuelStep.${step.key}`)}
            className='h-12 min-w-11 px-1 text-base data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground'
          >
            {t(`loaner.fuelStep.${step.key}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {error ? (
        <p id={errorId} role='alert' className='text-sm text-destructive'>
          {t(`loaner.fieldError.${error}`)}
        </p>
      ) : null}
    </div>
  )
}
