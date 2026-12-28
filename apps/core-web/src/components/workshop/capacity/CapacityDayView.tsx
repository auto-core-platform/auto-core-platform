import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatDateLabel, formatWeekdayShort } from '@/lib/format'
import { bayKindLabel, plannerBayLabel, useBayKindLabels } from '@/features/workshop/planner/planner-bay-label'
import { formatTotalBooked, formatTotalFree, dayUtilizationLevel } from '@/features/workshop/capacity/capacity-totals'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { cn } from '@/lib/utils'
import { CAPACITY_DAY_PARAM } from '@/features/workshop/capacity/capacity-view-params'
import { CapacityDayConflicts } from './CapacityDayConflicts'
import { CapacityDayStaffing } from './CapacityDayStaffing'
import { CapacityCell } from './CapacityCell'
import { useCapacityCellActions } from './use-capacity-cell-actions'
import { CapacityUnassignedCell } from './CapacityUnassignedCell'

type CapacityBay = WorkshopCapacityWeek['bays'][number]
type CapacityDay = WorkshopCapacityWeek['days'][number]

type CapacityDayViewProps = {
  week: WorkshopCapacityWeek
}

/** One day at a time for tablet and phone: day tabs, then bays stacked, chips in full width. */
export function CapacityDayView({ week }: CapacityDayViewProps) {
  const { t } = useTranslation('workshop')
  const cellActions = useCapacityCellActions(week)
  const [searchParams] = useSearchParams()
  const [picked, setPicked] = React.useState(() => searchParams.get(CAPACITY_DAY_PARAM))
  const fallback = week.days.some((day) => day.date === week.today) ? week.today : week.days[0]?.date
  const selected = week.days.find((day) => day.date === picked)?.date ?? fallback
  const dayIndex = week.days.findIndex((day) => day.date === selected)
  const day = week.days[dayIndex]
  if (!day) return null

  const unassigned = week.unassigned[dayIndex]
  const showUnassigned = (unassigned?.orders.length ?? 0) > 0

  return (
    <div className="space-y-3" data-testid="capacity-day-view">
      <div role="group" aria-label={t('capacity.dayView.days')} className="grid grid-cols-7 gap-1">
        {week.days.map((item) => (
          <button
            key={item.date}
            type="button"
            aria-pressed={item.date === selected}
            data-today={item.date === week.today ? 'true' : undefined}
            aria-label={formatDateLabel(item.date, week.timezone)}
            onClick={() => setPicked(item.date)}
            className={cn(
              'flex min-h-11 flex-col items-center justify-center rounded-md border px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              item.date === selected
                ? 'border-foreground bg-foreground text-background'
                : 'border-border bg-card text-foreground',
              item.date === week.today && item.date !== selected && 'border-primary bg-primary/10 font-semibold text-primary',
              item.date < week.today && item.date !== selected && 'text-muted-foreground',
            )}
          >
            <span className="font-medium">{formatWeekdayShort(item.date)}</span>
            <span className="tabular-nums">{Number(item.date.slice(8, 10))}</span>
          </button>
        ))}
      </div>

      <CapacityDayCard day={day} week={week} />

      <ul className="space-y-3">
        {showUnassigned && unassigned ? (
          <li data-testid="capacity-unassigned-row">
            <h3 className="mb-1 text-sm font-medium text-foreground">{t('capacity.weekGrid.unassigned')}</h3>
            <CapacityUnassignedCell cell={unassigned} timezone={week.timezone} />
          </li>
        ) : null}
        {week.bays.map((bay) => (
          <CapacityDayBay key={bay.id} bay={bay} week={week} dayIndex={dayIndex} cellActions={cellActions} />
        ))}
      </ul>
    </div>
  )
}

type CapacityDayBayProps = {
  bay: CapacityBay
  week: WorkshopCapacityWeek
  dayIndex: number
  cellActions: ReturnType<typeof useCapacityCellActions>
}

function CapacityDayBay({ bay, week, dayIndex, cellActions }: CapacityDayBayProps) {
  const { t } = useTranslation('workshop')
  const bayKindLabels = useBayKindLabels()
  const cell = bay.days[dayIndex]
  if (!cell) return null
  return (
    <li>
      <h3 className="mb-1 text-sm font-medium text-foreground">
        {plannerBayLabel(bay, t('capacity.weekGrid.inactiveBay'), bayKindLabel(bay, bayKindLabels))}
      </h3>
      <CapacityCell
        cell={cell}
        bayName={bay.name}
        timezone={week.timezone}
        inactive={bay.isActive === false}
        isPast={cell.date < week.today}
        {...cellActions(bay, cell)}
      />
    </li>
  )
}

/** Header card of the picked day: opening hours, staffing and the day total. */
function CapacityDayCard({ day, week }: { day: CapacityDay; week: WorkshopCapacityWeek }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <h2 className="text-sm font-semibold text-foreground">{formatDateLabel(day.date, week.timezone)}</h2>
      <p className="text-xs text-muted-foreground">
        {day.isClosed ? (day.holidayName ?? t('planner.grid.closed')) : `${day.openTime} – ${day.closeTime}`}
        {day.bookedHours > 0 ? ` · ${t('capacity.weekGrid.dayBooked', { hours: formatHours(day.bookedHours) })}` : ''}
        {day.date === week.today ? ` · ${t('capacity.weekGrid.today')}` : ''}
      </p>
      <div className="mt-1">
        <CapacityDayStaffing day={day} showAbsent />
      </div>
      {day.date >= week.today ? <CapacityDayTotal day={day} /> : null}
      <CapacityDayConflicts week={week} date={day.date} view="bay" />
    </div>
  )
}

function CapacityDayTotal({ day }: { day: CapacityDay }) {
  const { t } = useTranslation('workshop')
  const level = dayUtilizationLevel(day)
  if (day.availableHours === 0 && level !== 'over') return null
  return (
    <p
      className={cn('mt-1 text-xs', level !== 'normal' && 'font-medium text-destructive')}
      data-testid="capacity-day-total"
      data-utilization={level}
      data-past="false"
    >
      <span className="font-semibold">{t('capacity.weekGrid.total')}: </span>
      {formatTotalBooked(day)} ·{' '}
      {day.availableHours > 0 ? formatTotalFree(day) : t('capacity.cell.overbooked', { hours: formatHours(day.bookedHours) })}
    </p>
  )
}
