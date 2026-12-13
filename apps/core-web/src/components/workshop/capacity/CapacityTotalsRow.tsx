import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { TableCell, TableFooter, TableHead, TableRow } from '@/components/ui/table'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { formatTotalBooked, formatTotalFree, dayUtilizationLevel } from '@/features/workshop/capacity/capacity-totals'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { cn } from '@/lib/utils'

/** Footer row "Gesamt": site-wide figures per day, all taken from the API. */
export function CapacityTotalsRow({ week }: { week: WorkshopCapacityWeek }) {
  const { t } = useTranslation('workshop')

  return (
    <TableFooter className="border-0 bg-transparent">
      <TableRow className="border-0 hover:bg-transparent" data-testid="capacity-totals-row">
        <TableHead
          scope="row"
          className="sticky left-0 z-10 h-auto bg-card px-3 py-3 align-top font-semibold text-foreground"
        >
          {t('capacity.weekGrid.total')}
        </TableHead>
        {week.days.map((day) => {
          const isPast = day.date < week.today
          const level = isPast ? 'normal' : dayUtilizationLevel(day)
          return (
            <TableCell
              key={day.date}
              aria-label={`${t('capacity.weekGrid.total')}, ${formatDateLabel(day.date, week.timezone)}`}
              data-utilization={level}
              data-past={isPast ? 'true' : 'false'}
              className={cn(
                'border-t border-border p-2 align-top text-xs',
                isPast && 'opacity-60',
                level !== 'normal' && 'text-destructive',
              )}
            >
              {isPast ? (
                day.bookedHours > 0 ? (
                  <span className="block text-muted-foreground">
                    {t('capacity.weekGrid.dayBooked', { hours: formatHours(day.bookedHours) })}
                  </span>
                ) : null
              ) : day.availableHours === 0 && level === 'over' ? (
                <>
                  <span className="block font-semibold">{formatTotalBooked(day)}</span>
                  <span className="block font-medium">
                    {t('capacity.cell.overbooked', { hours: formatHours(day.bookedHours) })}
                  </span>
                </>
              ) : day.availableHours > 0 ? (
                <>
                  <span className="block font-semibold">{formatTotalBooked(day)}</span>
                  <span className="block">{formatTotalFree(day)}</span>
                  {level !== 'normal' ? (
                    <span className="block font-medium">{t('capacity.weekGrid.totalHigh')}</span>
                  ) : null}
                </>
              ) : (
                <span className="block text-muted-foreground">
                  {day.bookedHours > 0
                    ? t('capacity.weekGrid.dayBooked', { hours: formatHours(day.bookedHours) })
                    : t('capacity.cell.closed')}
                </span>
              )}
            </TableCell>
          )
        })}
      </TableRow>
    </TableFooter>
  )
}
