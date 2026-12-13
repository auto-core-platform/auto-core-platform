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
              <CapacityTotalsBody day={day} level={level} isPast={isPast} />
            </TableCell>
          )
        })}
      </TableRow>
    </TableFooter>
  )
}

type CapacityDay = WorkshopCapacityWeek['days'][number]

function BookedOnly({ day }: { day: CapacityDay }) {
  const { t } = useTranslation('workshop')
  return (
    <span className="block text-muted-foreground">
      {day.bookedHours > 0
        ? t('capacity.weekGrid.dayBooked', { hours: formatHours(day.bookedHours) })
        : t('capacity.cell.closed')}
    </span>
  )
}

/** Cell content: past days show booked hours only, a day booked above no hours says overbooked. */
function CapacityTotalsBody({ day, level, isPast }: { day: CapacityDay; level: string; isPast: boolean }) {
  const { t } = useTranslation('workshop')
  if (isPast) return day.bookedHours > 0 ? <BookedOnly day={day} /> : null
  if (day.availableHours === 0 && level === 'over') {
    return (
      <>
        <span className="block font-semibold">{formatTotalBooked(day)}</span>
        <span className="block font-medium">{t('capacity.cell.overbooked', { hours: formatHours(day.bookedHours) })}</span>
      </>
    )
  }
  if (day.availableHours === 0) return <BookedOnly day={day} />
  return (
    <>
      <span className="block font-semibold">{formatTotalBooked(day)}</span>
      <span className="block">{formatTotalFree(day)}</span>
      {level !== 'normal' ? <span className="block font-medium">{t('capacity.weekGrid.totalHigh')}</span> : null}
    </>
  )
}
