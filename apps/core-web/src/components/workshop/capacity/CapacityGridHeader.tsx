import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { CAPACITY_DAY_PARAM, type CapacityView } from '@/features/workshop/capacity/capacity-view-params'
import { CapacityDayConflicts } from './CapacityDayConflicts'
import { CapacityDayStaffing } from './CapacityDayStaffing'
import { cn } from '@/lib/utils'

type CapacityGridHeaderProps = {
  week: WorkshopCapacityWeek
  /** Label of the row-header column ("Arbeitsplatz" or "Mechaniker"). */
  firstColumn: string
  view: CapacityView
}

/** The mechanic grid scrolls sideways on small screens: bring the day a hint named into view. */
function scrollToDay(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
}

const TARGET_DAY_PROPS = { ref: scrollToDay, 'data-target-day': 'true' }

/** Header row shared by the bay and the mechanic grid: day, opening hours, booked hours. */
export function CapacityGridHeader({ week, firstColumn, view }: CapacityGridHeaderProps) {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const targetDay = searchParams.get(CAPACITY_DAY_PARAM)
  return (
    <TableHeader>
      <TableRow className="border-0 hover:bg-transparent">
        <TableHead
          scope="col"
          className="sticky left-0 z-10 h-auto w-28 border-b border-border bg-card px-3 py-2 font-semibold text-foreground"
        >
          {firstColumn}
        </TableHead>
        {week.days.map((day) => (
          <TableHead
            key={day.date}
            scope="col"
            {...(day.date === targetDay ? TARGET_DAY_PROPS : undefined)}
            data-today={day.date === week.today ? 'true' : undefined}
            className={cn(
              'h-auto border-b border-border px-2 py-2 align-top font-semibold text-foreground',
              day.date === week.today && 'bg-primary/10',
              day.date < week.today && 'text-muted-foreground',
              'data-[target-day=true]:ring-2 data-[target-day=true]:ring-inset data-[target-day=true]:ring-ring',
            )}
          >
            <span className="block">{formatDateLabel(day.date, week.timezone)}</span>
            <span className="block text-xs font-normal text-muted-foreground">
              {day.isClosed ? (day.holidayName ?? t('planner.grid.closed')) : `${day.openTime} – ${day.closeTime}`}
            </span>
            <CapacityDayStaffing day={day} />
            {day.bookedHours > 0 ? (
              <span className="block text-xs font-normal text-muted-foreground">
                {t('capacity.weekGrid.dayBooked', { hours: formatHours(day.bookedHours) })}
              </span>
            ) : null}
            <CapacityDayConflicts week={week} date={day.date} view={view} />
            {day.date === week.today ? (
              <span className="block text-xs font-semibold text-primary">{t('capacity.weekGrid.today')}</span>
            ) : null}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  )
}
