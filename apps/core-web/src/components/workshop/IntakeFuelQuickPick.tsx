import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { LOANER_FUEL_STEPS } from '@/pages/workshop/loaner-fuel-steps'

const QUICK_STEPS = LOANER_FUEL_STEPS.filter(({ percent }) => percent % 25 === 0)

/** One tap for empty, ¼, ½, ¾ or full; the number field stays for values in between (AUT-3920). */
export function IntakeFuelQuickPick({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={value}
      onValueChange={(next) => next && onChange(next)}
      aria-label={t('orderIntake.fuelQuickPick')}
      className="grid grid-cols-5 gap-1"
    >
      {QUICK_STEPS.map((step) => (
        <ToggleGroupItem
          key={step.percent}
          value={String(step.percent)}
          className="h-11 min-w-11 px-1 text-base data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          {t(`loaner.fuelStep.${step.key}`)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
