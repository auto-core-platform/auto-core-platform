import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { useDroppable } from '@dnd-kit/core'
import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import {
  getEffectiveHours,
  buildDayWindow,
  isBookingInHoursConflict,
  type EffectiveHours,
} from '@/features/workshop/planner/planner-hours'
import { isPastPlannerDate } from '@/features/workshop/planner/planner-past'
import { addLocalDays, formatDateLabel, formatLocalDate, localDateRangeToUtc } from '@/features/workshop/planner/planner-time'
import { plannerBayLabel, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import { PlannerBookingBlock } from './PlannerBookingBlock'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

type PlannerWeekGridProps = {
  bays: PlannerBayLike[]
  dates: string[]
  timezone: string
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  bookings: PlannerBooking[]
  onDayClick: (bayId: string, date: string, startIso: string) => void
  onShowDay: (date: string) => void
  /** Injectable clock for tests; defaults to the current time. */
  now?: Date
}

const VISIBLE_BOOKINGS = 2

function weekCellTone(isPast: boolean, isOver: boolean, isClosed: boolean): string {
  if (isPast) return 'bg-muted text-muted-foreground'
  if (isOver) return 'bg-muted'
  return isClosed ? 'bg-muted/50' : 'bg-card hover:bg-muted/50'
}

function WeekCellNote({ isPast, hours }: { isPast: boolean; hours: EffectiveHours }) {
  const { t } = useTranslation('workshop')
  if (!isPast && !hours.isClosed) return null
  let text = t('planner.grid.past')
  if (!isPast) {
    text = hours.holidayName
      ? t('planner.grid.closedWithHoliday', { name: hours.holidayName })
      : t('planner.grid.closed')
  }
  return <p className="text-xs text-muted-foreground px-1">{text}</p>
}

function WeekDayCell({
  bayId,
  date,
  timezone,
  startIso,
  hours,
  bookings,
  isPast,
  isInactiveBay,
  now,
  onDayClick,
  onShowDay,
}: {
  bayId: string
  date: string
  timezone: string
  startIso: string
  hours: EffectiveHours
  bookings: PlannerBooking[]
  isPast: boolean
  /** Deactivated bay: no new bookings and no drops. */
  isInactiveBay: boolean
  now: Date
  onDayClick: (bayId: string, date: string, startIso: string) => void
  onShowDay: (date: string) => void
}) {
  const { t } = useTranslation('workshop')
  const droppableId = `planner-week-slot-${bayId}__${date}`
  const { isOver, setNodeRef } = useDroppable({ id: droppableId, disabled: isPast || isInactiveBay })
  const sortedBookings = [...bookings].sort(
    (a, b) => Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt),
  )
  const hiddenCount = sortedBookings.length - VISIBLE_BOOKINGS

  return (
    <div
      ref={setNodeRef}
      data-testid={droppableId}
      data-past={isPast ? 'true' : undefined}
      className={`relative flex min-h-24 flex-col items-start gap-1 border-r border-b border-border p-1 transition-colors ${weekCellTone(isPast || isInactiveBay, isOver, hours.isClosed)}`}
    >
      <WeekCellNote isPast={isPast} hours={hours} />
      <button
        type="button"
        disabled={isPast || isInactiveBay}
        className="absolute inset-0 z-0 disabled:cursor-not-allowed"
        onClick={() => onDayClick(bayId, date, startIso)}
        aria-label={t('planner.grid.bookSlotAria')}
      />
      {sortedBookings.slice(0, VISIBLE_BOOKINGS).map((booking) => (
        <PlannerBookingBlock
          key={booking.orderId}
          booking={booking}
          isConflict={isBookingInHoursConflict(booking, hours, timezone, date, now)}
          week={{ date, timezone }}
        />
      ))}
      {hiddenCount > 0 && (
        <button
          type="button"
          className="relative z-10 min-h-6 rounded-full border border-border bg-muted px-2 text-xs font-medium text-foreground hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring max-sm:min-h-11 max-sm:min-w-11"
          aria-label={t('planner.grid.moreOrders', { count: hiddenCount, date: formatDateLabel(date, timezone) })}
          onClick={() => onShowDay(date)}
        >
          {`+${hiddenCount}`}
        </button>
      )}
    </div>
  )
}

export function PlannerWeekGrid({
  bays,
  dates,
  timezone,
  openings,
  holidays,
  bookings,
  onDayClick,
  onShowDay,
  now = new Date(),
}: PlannerWeekGridProps) {
  const { t } = useTranslation('workshop')
  const todayDate = formatLocalDate(now, timezone)
  const days = dates.map((date) => {
    const hours = getEffectiveHours(date, openings, holidays)
    const { from, to } = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
    return {
      date,
      hours,
      isPast: isPastPlannerDate(date, now, timezone),
      from: Date.parse(from),
      to: Date.parse(to),
      startIso: buildDayWindow(hours, timezone, date).start.toISOString(),
    }
  })

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <div
        className="grid min-w-max"
        style={{ gridTemplateColumns: `140px repeat(${dates.length}, minmax(128px, 1fr))` }}
      >
        <div className="border-b border-border bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground">
          {t('planner.grid.bay')}
        </div>
        {dates.map((date) => (
          <div
            key={date}
            data-today={date === todayDate ? 'true' : undefined}
            aria-current={date === todayDate ? 'date' : undefined}
            className={`border-b border-l border-border px-2 py-2 text-center text-xs font-medium ${
              date === todayDate ? 'bg-primary text-primary-foreground' : 'bg-muted/50 text-muted-foreground'
            }`}
          >
            {formatDateLabel(date, timezone)}
          </div>
        ))}

        {bays.map((bay) => (
          <Fragment key={bay.id}>
            <div className="border-b border-border px-3 py-2 text-sm font-semibold text-foreground">
              {plannerBayLabel(bay, t('planner.grid.inactiveBay'))}
            </div>
            {days.map(({ date, hours, isPast, from, to, startIso }) => {
              const dayBookings = bookings.filter(
                (booking) =>
                  booking.bayId === bay.id &&
                  Date.parse(booking.scheduledStartAt) < to &&
                  Date.parse(booking.scheduledEndAt) > from,
              )
              return (
                <WeekDayCell
                  key={`${bay.id}-${date}`}
                  bayId={bay.id}
                  date={date}
                  timezone={timezone}
                  startIso={startIso}
                  hours={hours}
                  isPast={isPast}
                  isInactiveBay={bay.isActive === false}
                  now={now}
                  bookings={dayBookings}
                  onDayClick={onDayClick}
                  onShowDay={onShowDay}
                />
              )
            })}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
