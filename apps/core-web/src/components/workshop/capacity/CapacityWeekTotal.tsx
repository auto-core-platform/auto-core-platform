import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatWeekTotal, utilizationLevel } from '@/features/workshop/capacity/capacity-totals'
import { cn } from '@/lib/utils'

/** Week sum next to the date range: booked / available, free and utilization from the API. */
export function CapacityWeekTotal({ week }: { week: WorkshopCapacityWeek }) {
  const { t } = useTranslation('workshop')
  if (week.bays.length === 0) return null

  return (
    <p
      className={cn(
        'ml-2 text-sm text-muted-foreground',
        utilizationLevel(week.totals.utilizationPercent) !== 'normal' && 'font-medium text-destructive',
      )}
      data-testid="capacity-week-total"
    >
      <span className="font-medium">{t('capacity.page.weekTotal')}: </span>
      {formatWeekTotal(week.totals)}
    </p>
  )
}
