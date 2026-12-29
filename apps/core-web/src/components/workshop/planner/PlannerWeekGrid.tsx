import { Fragment, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useDroppable } from '@dnd-kit/core'
import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import {
  getEffectiveHours,
  buildDayWindow,
  bookingHoursConflict,
  type EffectiveHours,
} from '@/features/workshop/planner/planner-hours'
import { isPastPlannerDate } from '@/features/workshop/planner/planner-past'
import { addLocalDays, formatDateLabel, formatLocalDate, localDateRangeToUtc } from '@/features/workshop/planner/planner-time'
import { bayKindLabel, plannerBayLabel, useBayKindLabels, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import { PlannerBookingBlock } from './PlannerBookingBlock'
import { PlannerAffectedFocusContext, PlannerHighlightContext } from './planner-pending-moves'
import { PlannerOnlineRequestBlock } from './PlannerOnlineRequestBlock'
import { usePlannerCompact } from './use-planner-compact'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type PlannerOnlineRequest = components['schemas']['PlannerOnlineRequestDto']

type PlannerWeekGridProps = {
  bays: PlannerBayLike[]
  dates: string[]
  timezone: string
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  bookings: PlannerBooking[]
  onDayClick: (bayId: string, date: string, startIso: string) => void
  onShowDay: (date: string) => void
  onlineRequests?: PlannerOnlineRequest[]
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

/** Search matches, then affected orders, come first so they are not folded into the "+N" chip (AUT-2082, AUT-4138). */
function splitWeekCellBookings(
  bookings: PlannerBooking[],
  highlighted: ReadonlySet<string>,
  focused: ReadonlySet<string> | null,
) {
  const rank = (booking: PlannerBooking) =>
    Number(highlighted.has(booking.orderId)) * 2 + Number(focused?.has(booking.orderId) ?? false)
  const sorted = [...bookings].sort(
    (a, b) =>
      rank(b) - rank(a) ||
      Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt),
  )
  const hidden = sorted.slice(VISIBLE_BOOKINGS)
  return {
    visible: sorted.slice(0, VISIBLE_BOOKINGS),
    hiddenCount: hidden.length,
    hiddenMatch: hidden.some((booking) => highlighted.has(booking.orderId)),
    hiddenAffected: hidden.some((booking) => focused?.has(booking.orderId)),
  }
}

function MoreOrdersChip({
  count,
  hasMatch,
  hasAffected,
  date,
  timezone,
  onShowDay,
}: {
  count: number
  hasMatch: boolean
  hasAffected: boolean
  date: string
  timezone: string
  onShowDay: (date: string) => void
}) {
  const { t } = useTranslation('workshop')
  if (count <= 0) return null
  return (
    <button
      type="button"
      data-highlighted={hasMatch ? 'true' : undefined}
      data-affected={hasAffected ? 'true' : undefined}
      className={`relative z-10 min-h-6 rounded-full border ${hasAffected ? 'border-2 border-foreground' : 'border-border'} bg-muted px-2 text-xs font-medium text-foreground hover:bg-accent ${hasMatch ? 'ring-2 ring-primary' : ''} focus-visible:ring-1 focus-visible:ring-ring max-lg:min-h-11 max-lg:min-w-11`}
      aria-label={t('planner.grid.moreOrders', { count, date: formatDateLabel(date, timezone) })}
      onClick={() => onShowDay(date)}
    >
      {`+${count}`}
    </button>
  )
}

function WeekDayCell({
  bayId,
  date,
  timezone,
  startIso,
  hours,
  bookings,
  onlineRequests,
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
  onlineRequests: PlannerOnlineRequest[]
  isPast: boolean
  /** Deactivated bay: no new bookings and no drops. */
  isInactiveBay: boolean
  now: Date
  onDayClick: (bayId: string, date: string, startIso: string) => void
  onShowDay: (date: string) => void
}) {
  const { t } = useTranslation('workshop')
  const droppableId = `planner-week-slot-${bayId}__${date}`
  const isBlocked = isPast || isInactiveBay
  const { isOver, setNodeRef } = useDroppable({ id: droppableId, disabled: isBlocked })
  const highlighted = useContext(PlannerHighlightContext)
  const focused = useContext(PlannerAffectedFocusContext)
  const { visible, hiddenCount, hiddenMatch, hiddenAffected } = splitWeekCellBookings(bookings, highlighted, focused)

  return (
    <div
      ref={setNodeRef}
      data-testid={droppableId}
      data-past={isPast ? 'true' : undefined}
      className={`relative flex min-h-24 flex-col items-start gap-1 border-r border-b border-border p-1 transition-colors ${weekCellTone(isBlocked, isOver, hours.isClosed)}`}
    >
      <WeekCellNote isPast={isPast} hours={hours} />
      <button
        type="button"
        disabled={isBlocked}
        className="absolute inset-0 z-0 disabled:cursor-not-allowed"
        onClick={() => onDayClick(bayId, date, startIso)}
        aria-label={t('planner.grid.bookSlotAria')}
      />
      {onlineRequests.map((request) => (
        <PlannerOnlineRequestBlock key={request.requestId} request={request} timezone={timezone} className="relative z-10 w-full" />
      ))}
      {visible.map((booking) => (
        <PlannerBookingBlock
          key={booking.orderId}
          booking={booking}
          conflict={bookingHoursConflict(booking, hours, timezone, date, now)}
          timezone={timezone}
          week={{ date, timezone }}
        />
      ))}
      <MoreOrdersChip count={hiddenCount} hasMatch={hiddenMatch} hasAffected={hiddenAffected} date={date} timezone={timezone} onShowDay={onShowDay} />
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
  onlineRequests = [],
  now = new Date(),
}: PlannerWeekGridProps) {
  const { t } = useTranslation('workshop')
  const bayKindLabels = useBayKindLabels()
  const todayDate = formatLocalDate(now, timezone)
  const compact = usePlannerCompact()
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

  const renderCell = (bay: PlannerBayLike, day: (typeof days)[number]) => {
    const { date, hours, isPast, from, to, startIso } = day
    const dayBookings = bookings.filter(
      (booking) =>
        booking.bayId === bay.id &&
        Date.parse(booking.scheduledStartAt) < to &&
        Date.parse(booking.scheduledEndAt) > from,
    )
    const dayRequests = onlineRequests.filter(
      (request) => request.bayId === bay.id && Date.parse(request.start) < to && Date.parse(request.end) > from,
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
        onlineRequests={dayRequests}
        onDayClick={onDayClick}
        onShowDay={onShowDay}
      />
    )
  }

  if (compact) {
    return (
      <div className="space-y-3" data-testid="planner-week-compact">
        {days.map((day) => (
          <section key={day.date} className="overflow-hidden rounded-lg border border-border bg-card">
            <h3
              data-today={day.date === todayDate ? 'true' : undefined}
              aria-current={day.date === todayDate ? 'date' : undefined}
              className={`border-b border-border px-3 py-2 text-sm font-semibold ${
                day.date === todayDate ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'
              }`}
            >
              {formatDateLabel(day.date, timezone)}
            </h3>
            {bays.map((bay) => (
              <div key={bay.id}>
                <div className="border-b border-border bg-muted/50 px-3 py-1 text-xs font-semibold text-foreground">
                  {plannerBayLabel(bay, t('planner.grid.inactiveBay'), bayKindLabel(bay, bayKindLabels))}
                </div>
                {renderCell(bay, day)}
              </div>
            ))}
          </section>
        ))}
      </div>
    )
  }

  return (
    <div data-testid="planner-grid-scroll" className="isolate overflow-x-auto lg:max-h-[75vh] rounded-lg border border-border bg-card">
      <div
        className="grid min-w-max"
        style={{ gridTemplateColumns: `140px repeat(${dates.length}, minmax(128px, 1fr))` }}
      >
        <div className="sticky top-0 left-0 z-50 border-b border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
          {t('planner.grid.bay')}
        </div>
        {dates.map((date) => (
          <div
            key={date}
            data-today={date === todayDate ? 'true' : undefined}
            aria-current={date === todayDate ? 'date' : undefined}
            className={`sticky top-0 z-40 border-b border-l border-border px-2 py-2 text-center text-xs font-medium ${
              date === todayDate ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
            }`}
          >
            {formatDateLabel(date, timezone)}
          </div>
        ))}

        {bays.map((bay) => (
          <Fragment key={bay.id}>
            <div className="sticky left-0 z-30 border-b border-border bg-card px-3 py-2 text-sm font-semibold text-foreground">
              {plannerBayLabel(bay, t('planner.grid.inactiveBay'), bayKindLabel(bay, bayKindLabels))}
            </div>
            {days.map((day) => renderCell(bay, day))}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
