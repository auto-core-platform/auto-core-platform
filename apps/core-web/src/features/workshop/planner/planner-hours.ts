import type { components } from '@/api/generated/openapi'
import { formatTimeInZone } from '@/lib/format'
import { bookingDayPart } from './planner-multiday'
import {
  formatLocalDate,
  isoWeekdayFromDate,
  parseHhMm,
  parseLocalDate,
  zonedWallClockToUtc,
} from './planner-time'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

export type EffectiveHours = {
  isClosed: boolean
  openTime: string | null
  closeTime: string | null
  breakStart?: string | null
  breakEnd?: string | null
  holidayName?: string
}

export function getEffectiveHours(
  date: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
): EffectiveHours {
  const holiday = holidays.find((row) => row.date === date)
  if (holiday) {
    return {
      isClosed: holiday.isClosed,
      openTime: holiday.openTime ?? null,
      closeTime: holiday.closeTime ?? null,
      holidayName: holiday.name,
    }
  }

  const { year, month, day } = parseLocalDate(date)
  const weekday = isoWeekdayFromDate(year, month, day)
  const opening = openings.find((row) => row.weekday === weekday)
  return {
    isClosed: opening?.isClosed ?? true,
    openTime: opening?.openTime ?? null,
    closeTime: opening?.closeTime ?? null,
    breakStart: opening?.breakStart ?? null,
    breakEnd: opening?.breakEnd ?? null,
  }
}

export type PlannerSlot = {
  start: Date
  end: Date
  label: string
  /** The slot lies in the day's break: it cannot be booked. */
  isBreak: boolean
}

function breakWindowOf(
  hours: EffectiveHours,
  timezone: string,
  date: string,
): { start: Date; end: Date } | null {
  if (hours.isClosed || !hours.breakStart || !hours.breakEnd) return null
  const { year, month, day } = parseLocalDate(date)
  const start = parseHhMm(hours.breakStart)
  const end = parseHhMm(hours.breakEnd)
  return {
    start: zonedWallClockToUtc(timezone, year, month, day, start.hour, start.minute),
    end: zonedWallClockToUtc(timezone, year, month, day, end.hour, end.minute),
  }
}

export function buildDayWindow(
  hours: EffectiveHours,
  timezone: string,
  date: string,
): { start: Date; end: Date } {
  const { year, month, day } = parseLocalDate(date)
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return {
      start: zonedWallClockToUtc(timezone, year, month, day, 0, 0),
      end: zonedWallClockToUtc(timezone, year, month, day + 1, 0, 0),
    }
  }
  const open = parseHhMm(hours.openTime)
  const close = parseHhMm(hours.closeTime)
  return {
    start: zonedWallClockToUtc(timezone, year, month, day, open.hour, open.minute),
    end: zonedWallClockToUtc(timezone, year, month, day, close.hour, close.minute),
  }
}

/** The real closing time of the day, or null on closed days (the window then spans to midnight). */
export function closingTimeOf(hours: EffectiveHours, window: { end: Date }): Date | null {
  return hours.isClosed || !hours.closeTime ? null : window.end
}

export function buildSlots(
  hours: EffectiveHours,
  slotMinutes: number,
  timezone: string,
  date: string,
): PlannerSlot[] {
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return []
  }

  const window = buildDayWindow(hours, timezone, date)
  const slots: PlannerSlot[] = []
  let cursor = window.start
  const slotMs = slotMinutes * 60 * 1000
  const pause = breakWindowOf(hours, timezone, date)

  while (cursor < window.end) {
    const next = new Date(cursor.getTime() + slotMs)
    const slotEnd = next > window.end ? window.end : next
    slots.push({
      start: cursor,
      end: slotEnd,
      label: formatTimeInZone(cursor.toISOString(), timezone) ?? '',
      isBreak: pause ? intervalsOverlap(cursor, slotEnd, pause.start, pause.end) : false,
    })
    cursor = next
  }

  return slots
}

export function intervalsOverlap(
  leftStart: Date,
  leftEnd: Date,
  rightStart: Date,
  rightEnd: Date,
): boolean {
  return leftStart < rightEnd && leftEnd > rightStart
}

export function isOutsideEffectiveHours(
  start: Date,
  end: Date,
  hours: EffectiveHours,
  timezone: string,
  date: string,
): boolean {
  if (hours.isClosed) {
    return true
  }
  if (!hours.openTime || !hours.closeTime) {
    return true
  }
  const window = buildDayWindow(hours, timezone, date)
  return start < window.start || end > window.end
}

export type OutsideHoursInfo = {
  isClosed: boolean
  openTime: string | null
  closeTime: string | null
}

/**
 * Shared plausibility check of the create sheet and drag & drop: null when the window lies inside
 * the opening hours of its start day, else the hours of that day (AUT-2063).
 */
export function outsideOpeningHours(
  start: Date,
  end: Date,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
  timezone: string,
): OutsideHoursInfo | null {
  const date = formatLocalDate(start, timezone)
  const hours = getEffectiveHours(date, openings, holidays)
  if (!isOutsideEffectiveHours(start, end, hours, timezone, date)) return null
  return { isClosed: hours.isClosed, openTime: hours.openTime, closeTime: hours.closeTime }
}

export type HoursConflict = { kind: 'CLOSED' | 'OUTSIDE_HOURS'; holidayName?: string }

/**
 * A booked appointment that now sits on a closed day or outside the opening window
 * (AUT-2137). Past appointments and floor occupancy are not conflicts.
 */
export function bookingHoursConflict(
  booking: { occupancyKind: string; scheduledStartAt: string; scheduledEndAt: string },
  hours: EffectiveHours,
  timezone: string,
  date: string,
  now: Date,
): HoursConflict | null {
  if (booking.occupancyKind !== 'BOOKING') return null
  const end = new Date(booking.scheduledEndAt)
  if (end <= now) return null
  const part = bookingDayPart(booking, date, timezone)
  // Multi-day: each day is checked on its own part; middle days are whole days and never conflict (AUT-2411).
  if (part && !part.startsToday && !part.endsToday) return null
  const window = hours.openTime && hours.closeTime ? buildDayWindow(hours, timezone, date) : null
  const start = part && !part.startsToday && window ? window.start : new Date(booking.scheduledStartAt)
  const partEnd = part && !part.endsToday && window ? window.end : end
  if (!isOutsideEffectiveHours(start, partEnd, hours, timezone, date)) return null
  // Same kinds as the settings impact check: a closed day reads "Closed", not "Outside hours".
  return hours.isClosed ? { kind: 'CLOSED', holidayName: hours.holidayName } : { kind: 'OUTSIDE_HOURS' }
}
