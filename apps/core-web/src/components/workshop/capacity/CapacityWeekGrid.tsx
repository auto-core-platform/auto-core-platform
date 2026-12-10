import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { CapacityCell } from './CapacityCell'
import { CapacityUnassignedCell } from './CapacityUnassignedCell'
import { plannerBayLabel } from '@/features/workshop/planner/planner-bay-label'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { buildMoveOptions, listSpaceOnSameDay } from '@/features/workshop/capacity/capacity-move'
import { useCapacityOrderMove } from './use-capacity-order-move'

type CapacityWeekGridProps = {
  week: WorkshopCapacityWeek
}

export function CapacityWeekGrid({ week }: CapacityWeekGridProps) {
  const { t } = useTranslation('workshop')
  const { move, movingId } = useCapacityOrderMove(week.timezone)
  const hasUnassigned = week.unassigned.some((cell) => cell.orders.length > 0)

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Table fixed className="min-w-[980px] border-separate border-spacing-0">
        <TableCaption className="sr-only">{t('capacity.weekGrid.caption')}</TableCaption>
        <TableHeader>
          <TableRow className="border-0 hover:bg-transparent">
            <TableHead
              scope="col"
              className="sticky left-0 z-10 h-auto w-28 border-b border-border bg-card px-3 py-2 font-semibold text-foreground"
            >
              {t('capacity.weekGrid.bay')}
            </TableHead>
            {week.days.map((day) => (
              <TableHead
                key={day.date}
                scope="col"
                className={cn(
                  'h-auto border-b border-border px-2 py-2 align-top font-semibold text-foreground',
                  day.date === week.today && 'bg-muted/50',
                )}
              >
                <span className="block">{formatDateLabel(day.date, week.timezone)}</span>
                <span className="block text-xs font-normal text-muted-foreground">
                  {day.isClosed
                    ? (day.holidayName ?? t('planner.grid.closed'))
                    : `${day.openTime} – ${day.closeTime}`}
                </span>
                {day.bookedHours > 0 ? (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t('capacity.weekGrid.dayBooked', { hours: formatHours(day.bookedHours) })}
                  </span>
                ) : null}
                {day.date === week.today ? (
                  <span className="block text-xs font-medium text-foreground">{t('capacity.weekGrid.today')}</span>
                ) : null}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {hasUnassigned ? (
            <TableRow className="border-0 hover:bg-transparent" data-testid="capacity-unassigned-row">
              <TableHead
                scope="row"
                className="sticky left-0 z-10 h-auto border-b border-border bg-card px-3 py-3 align-top font-medium text-foreground"
              >
                {t('capacity.weekGrid.unassigned')}
              </TableHead>
              {week.unassigned.map((cell) => (
                <TableCell
                  key={cell.date}
                  aria-label={`${t('capacity.weekGrid.unassigned')}, ${formatDateLabel(cell.date, week.timezone)}`}
                  className="border-b border-border p-1 align-top"
                >
                  <CapacityUnassignedCell cell={cell} timezone={week.timezone} />
                </TableCell>
              ))}
            </TableRow>
          ) : null}
          {week.bays.map((bay) => {
            const bayLabel = plannerBayLabel(bay, t('capacity.weekGrid.inactiveBay'))
            return (
            <TableRow key={bay.id} className="border-0 hover:bg-transparent">
              <TableHead
                scope="row"
                className="sticky left-0 z-10 h-auto border-b border-border bg-card px-3 py-3 align-top font-medium text-foreground"
              >
                {bayLabel}
              </TableHead>
              {bay.days.map((cell) => (
                <TableCell
                  key={cell.date}
                  aria-label={`${bayLabel}, ${formatDateLabel(cell.date, week.timezone)}`}
                  className="border-b border-border p-1 align-top"
                >
                  <CapacityCell
                    cell={cell}
                    bayName={bay.name}
                    timezone={week.timezone}
                    inactive={bay.isActive === false}
                    bayId={bay.id}
                    space={cell.isOverbooked ? listSpaceOnSameDay(week, bay.id, cell.date) : []}
                    moveOptions={bay.isActive === false ? undefined : buildMoveOptions(week, bay.id, cell.date)}
                    movingId={movingId}
                    onMove={move}
                  />
                </TableCell>
              ))}
            </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
