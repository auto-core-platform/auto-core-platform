import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { addLocalDays, formatDateLabel } from '@/features/workshop/planner/planner-time'
import { startOfWeekMonday } from '@/lib/format'

interface CapacityWeekToolbarProps {
  shownWeekStart: string | undefined
  week: { weekStart: string; timezone: string } | undefined
  onWeekChange: (weekStart: string | undefined) => void
}

export function CapacityWeekToolbar({ shownWeekStart, week, onWeekChange }: CapacityWeekToolbarProps) {
  const { t } = useTranslation('workshop')
  const shift = (days: number) => {
    if (shownWeekStart) onWeekChange(addLocalDays(shownWeekStart, days))
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="icon" aria-label={t('capacity.page.previousWeek')} disabled={!shownWeekStart} onClick={() => shift(-7)}>
        <ChevronLeft />
      </Button>
      <Button variant="outline" onClick={() => onWeekChange(undefined)}>
        {t('capacity.page.thisWeek')}
      </Button>
      <Button variant="outline" size="icon" aria-label={t('capacity.page.nextWeek')} disabled={!shownWeekStart} onClick={() => shift(7)}>
        <ChevronRight />
      </Button>
      {week ? (
        <p className="ml-2 text-sm font-medium text-foreground">
          {formatDateLabel(week.weekStart, week.timezone)} –{' '}
          {formatDateLabel(addLocalDays(week.weekStart, 6), week.timezone)}
        </p>
      ) : null}
      <div className="w-44">
        <DateField
          value={shownWeekStart ?? ''}
          onChange={(iso) => {
            if (iso) onWeekChange(startOfWeekMonday(iso))
          }}
          disabled={!shownWeekStart}
          aria-label={t('capacity.page.jumpToDate')}
          data-testid="capacity-jump-date"
        />
      </div>
    </div>
  )
}
