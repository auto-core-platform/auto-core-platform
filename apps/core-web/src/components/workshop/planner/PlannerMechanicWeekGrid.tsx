import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { formatHours } from '@/lib/format'
import type { components } from '@/api/generated/openapi'
import { useWorkshopResources, type PlannerBooking } from '@/api/workshop'
import { getEffectiveHours } from '@/features/workshop/planner/planner-hours'
import { addLocalDays, formatDateLabel, localDateRangeToUtc } from '@/features/workshop/planner/planner-time'
import {
  NO_MECHANIC_ROW_ID,
  buildMechanicRows,
  mechanicAwayDayPartOn,
  plannedHours,
} from '@/features/workshop/planner/planner-mechanic-rows'
import type { LeaveDayPart } from '@/features/workshop/planner/planner-away'
import { PlannerBookingBlock } from './PlannerBookingBlock'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type EmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

type Props = {
  dates: string[]
  timezone: string
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  bookings: PlannerBooking[]
  employeesAway: EmployeeAway[]
  onShowDay: (date: string) => void
}

type DayRange = { date: string; from: number; to: number; isClosed: boolean }

function formatAwayLabel(
  awayDayPart: LeaveDayPart | null,
  t: ReturnType<typeof useTranslation<'workshop'>>['t'],
): string | null {
  if (awayDayPart === 'MORNING' || awayDayPart === 'AFTERNOON') {
    return t('planner.grid.awayHalfDay', { part: t(`dayPart.${awayDayPart}`) })
  }
  return awayDayPart === 'FULL' ? t('planner.grid.awayLabel') : null
}

function MechanicDayCell({
  rowId,
  day,
  timezone,
  bookings,
  allBookings,
  awayDayPart,
  onShowDay,
}: {
  rowId: string
  timezone: string
  day: DayRange
  bookings: PlannerBooking[]
  /** Unfiltered: a row also owns hours of tasks on other mechanics' bookings. */
  allBookings: PlannerBooking[]
  awayDayPart: LeaveDayPart | null
  onShowDay: (date: string) => void
}) {
  const { t } = useTranslation('workshop')
  const sorted = [...bookings].sort((a, b) => Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt))
  const hours = plannedHours(allBookings, rowId, day.from, day.to)
  const isFullAway = awayDayPart === 'FULL'
  const tone = isFullAway ? 'bg-muted text-muted-foreground' : day.isClosed ? 'bg-muted/50' : 'bg-card'
  const awayLabel = formatAwayLabel(awayDayPart, t)
  return (
    <div
      data-testid={`planner-mechanic-cell-${rowId}__${day.date}`}
      data-away={awayDayPart !== null ? 'true' : undefined}
      className={`flex min-h-24 flex-col items-start gap-1 border-r border-b border-border p-1 ${tone}`}
    >
      {awayLabel && <p className="px-1 text-xs font-medium">{awayLabel}</p>}
      {sorted.map((booking) => (
        <PlannerBookingBlock
          key={booking.orderId}
          booking={booking}
          timezone={timezone}
          week={{ date: day.date, timezone }}
          noDrag
        />
      ))}
      {rowId !== NO_MECHANIC_ROW_ID && hours > 0 && (
        <button
          type="button"
          data-testid={`planner-mechanic-hours-${rowId}__${day.date}`}
          className="mt-auto rounded-full px-2 text-xs font-medium tabular-nums text-muted-foreground hover:bg-accent max-sm:min-h-11"
          aria-label={t('planner.rows.showDay', { date: formatDateLabel(day.date, timezone) })}
          onClick={() => onShowDay(day.date)}
        >
          {formatHours(hours)}
        </button>
      )}
    </div>
  )
}

export function PlannerMechanicWeekGrid({ dates, timezone, openings, holidays, bookings, employeesAway, onShowDay }: Props) {
  const { t } = useTranslation('workshop')
  const { data: resources } = useWorkshopResources()
  const mechanics = (resources?.mechanics ?? []).filter((mechanic) => mechanic.isActive !== false)
  const rows = buildMechanicRows(mechanics, bookings)
  const days: DayRange[] = dates.map((date) => {
    const { from, to } = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
    return { date, from: Date.parse(from), to: Date.parse(to), isClosed: getEffectiveHours(date, openings, holidays).isClosed }
  })
  const allRows = [...rows.map((row) => ({ id: row.id, label: row.name ?? '' })), { id: NO_MECHANIC_ROW_ID, label: t('planner.rows.none') }]

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card" data-testid="planner-mechanic-grid">
      <div className="grid min-w-max" style={{ gridTemplateColumns: `140px repeat(${dates.length}, minmax(128px, 1fr))` }}>
        <div className="border-b border-border bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground">
          {t('planner.rows.mechanic')}
        </div>
        {dates.map((date) => (
          <div key={date} className="border-b border-l border-border bg-muted/50 px-2 py-2 text-center text-xs font-medium text-muted-foreground">
            {formatDateLabel(date, timezone)}
          </div>
        ))}
        {allRows.map((row) => (
          <Fragment key={row.id}>
            <div data-testid={`planner-mechanic-row-${row.id}`} className="border-b border-border px-3 py-2 text-sm font-semibold text-foreground">
              {row.label}
            </div>
            {days.map((day) => (
              <MechanicDayCell
                key={`${row.id}-${day.date}`}
                rowId={row.id}
                day={day}
                timezone={timezone}
                bookings={bookings.filter(
                  (booking) =>
                    (booking.mechanicId ?? NO_MECHANIC_ROW_ID) === row.id &&
                    Date.parse(booking.scheduledStartAt) < day.to &&
                    Date.parse(booking.scheduledEndAt) > day.from,
                )}
                allBookings={bookings}
                awayDayPart={row.id !== NO_MECHANIC_ROW_ID ? mechanicAwayDayPartOn(row.id, day.date, employeesAway) : null}
                onShowDay={onShowDay}
              />
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
