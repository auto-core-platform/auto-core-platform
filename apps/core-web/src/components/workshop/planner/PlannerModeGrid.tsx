import type { PlannerBooking } from '@/api/workshop'
import type { PlannerViewMode } from './PlannerViewToggle'
import { PlannerDayGrid } from './PlannerDayGrid'
import { PlannerWeekGrid } from './PlannerWeekGrid'
import { PlannerMechanicWeekGrid } from './PlannerMechanicWeekGrid'
import type { EffectiveHours, PlannerSlot } from '@/features/workshop/planner/planner-hours'
import type { components } from '@/api/generated/openapi'
import type { PlannerRowMode } from '@/features/workshop/planner/planner-view-mode'
import type { PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

export function PlannerModeGrid({
  viewMode,
  rowMode,
  employeesAway,
  bays,
  anchorDate,
  plannerTimezone,
  daySlots,
  dayHours,
  weekDates,
  openings,
  holidays,
  bookings,
  onlineRequests,
  onDaySlotClick,
  onWeekDayClick,
  onShowDay,
}: {
  viewMode: PlannerViewMode
  rowMode: PlannerRowMode
  employeesAway: components['schemas']['PlannerEmployeeAwayDto'][]
  bays: PlannerBayLike[]
  anchorDate: string
  plannerTimezone: string
  daySlots: PlannerSlot[]
  dayHours: EffectiveHours | null
  weekDates: string[]
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  bookings: PlannerBooking[]
  onlineRequests: components['schemas']['PlannerOnlineRequestDto'][]
  onDaySlotClick: (bayId: string, startIso: string) => void
  onWeekDayClick: (bayId: string, date: string, startIso: string) => void
  onShowDay: (date: string) => void
}) {
  if (viewMode === 'day') {
    return (
      <PlannerDayGrid
        bays={bays}
        date={anchorDate}
        timezone={plannerTimezone}
        slots={daySlots}
        hours={dayHours ?? { isClosed: true, openTime: null, closeTime: null }}
        bookings={bookings}
        onSlotClick={onDaySlotClick}
        onlineRequests={onlineRequests}
      />
    )
  }

  if (rowMode === 'mechanic') {
    return (
      <PlannerMechanicWeekGrid
        dates={weekDates}
        timezone={plannerTimezone}
        openings={openings}
        holidays={holidays}
        bookings={bookings}
        employeesAway={employeesAway}
        onShowDay={onShowDay}
      />
    )
  }

  return (
    <PlannerWeekGrid
      bays={bays}
      dates={weekDates}
      timezone={plannerTimezone}
      openings={openings}
      holidays={holidays}
      bookings={bookings}
      onDayClick={onWeekDayClick}
      onShowDay={onShowDay}
      onlineRequests={onlineRequests}
    />
  )
}
