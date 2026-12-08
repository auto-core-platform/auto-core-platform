import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  matchPeriodPreset,
  PERIOD_PRESET_IDS,
  resolvePeriodPreset,
  shiftPeriodByMonth,
  type PeriodRange,
} from '@/lib/period-presets'

/** Quick picks (previous/current month, quarters, fiscal year) and month arrows for a Von/Bis period. */
export function PeriodQuickSelect({
  period,
  fiscalYearStartMonth,
  onChange,
}: {
  period: PeriodRange
  fiscalYearStartMonth?: number | null
  onChange: (period: PeriodRange) => void
}) {
  const { t } = useTranslation('common')
  const active = matchPeriodPreset(period, new Date(), fiscalYearStartMonth)
  const canShift = shiftPeriodByMonth(period, 1) !== null
  const shift = (direction: -1 | 1) => {
    const next = shiftPeriodByMonth(period, direction)
    if (next) onChange(next)
  }

  return (
    <div role="group" aria-label={t('period.quickSelect')} className="mb-4 flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="icon"
        disabled={!canShift}
        aria-label={t('period.previousMonthShift')}
        onClick={() => shift(-1)}
      >
        <ChevronLeft />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon"
        disabled={!canShift}
        aria-label={t('period.nextMonthShift')}
        onClick={() => shift(1)}
      >
        <ChevronRight />
      </Button>
      {PERIOD_PRESET_IDS.map((preset) => (
        <Button
          key={preset}
          type="button"
          size="sm"
          variant={active === preset ? 'default' : 'outline'}
          aria-pressed={active === preset}
          onClick={() => onChange(resolvePeriodPreset(preset, new Date(), fiscalYearStartMonth))}
        >
          {t(`period.presets.${preset}`)}
        </Button>
      ))}
      <span
        className="px-1 text-xs text-muted-foreground"
        data-testid="period-custom-indicator"
      >
        {active === null ? t('period.custom') : null}
      </span>
    </div>
  )
}
