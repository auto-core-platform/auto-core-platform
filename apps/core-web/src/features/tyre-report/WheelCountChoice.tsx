import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { WHEEL_COUNTS, layoutAxle, layoutPositions, type WheelAxle, type WheelPosition } from './tyre-wheel-layout'

const AXLES: readonly WheelAxle[] = ['front', 'rear']

function Choices<T extends string | number>({ legend, options, value, label, onPick }: {
  legend: string
  options: readonly T[]
  value: number | T
  label: (option: T) => string
  onPick: (option: T) => void
}) {
  const name = useId()
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex gap-2">
        {options.map((option) => (
          <label key={option} className={cn(
            'relative flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-md border px-2 text-sm focus-within:ring-2 focus-within:ring-ring sm:flex-none sm:px-4',
            option === value && 'border-primary bg-primary text-primary-foreground',
          )}>
            <input type="radio" className="sr-only" name={name} checked={option === value} onChange={() => onPick(option)} />
            {label(option)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** "2 · 4 · 5 wheels"; two wheels also ask for the axle. */
export function WheelCountChoice({ positions, onChange }: { positions: WheelPosition[]; onChange: (positions: WheelPosition[]) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-3">
      <Choices legend={t('tyreReport.wheelCount.label')} options={WHEEL_COUNTS} value={positions.length}
        label={(value) => t('tyreReport.wheelCount.option', { value })}
        onPick={(count) => onChange(layoutPositions(count, layoutAxle(positions)))} />
      {positions.length === 2 && (
        <Choices legend={t('tyreReport.wheelCount.axle')} options={AXLES} value={layoutAxle(positions)}
          label={(axle) => t(`tyreReport.wheelCount.${axle}`)}
          onPick={(axle) => onChange(layoutPositions(2, axle))} />
      )}
    </div>
  )
}
