import { addLocalDays, formatLocalDate } from './planner-time'

export type BookingDayPart = {
  /** 1-based position of the date within the booking. */
  index: number
  count: number
  startsToday: boolean
  endsToday: boolean
}

type Span = { scheduledStartAt: string; scheduledEndAt: string }

/** Local dates the booking touches; an end exactly at midnight belongs to the previous day. */
function bookingDates(booking: Span, timezone: string): string[] {
  const start = new Date(booking.scheduledStartAt)
  const end = new Date(booking.scheduledEndAt)
  const first = formatLocalDate(start, timezone)
  const last = formatLocalDate(new Date(Math.max(start.getTime(), end.getTime() - 1)), timezone)
  const dates = [first]
  while (dates[dates.length - 1] < last) dates.push(addLocalDays(dates[dates.length - 1], 1))
  return dates
}

/** Which part of a multi-day booking a date shows; null for single-day bookings and untouched dates (AUT-2411). */
export function bookingDayPart(booking: Span, date: string, timezone: string): BookingDayPart | null {
  const dates = bookingDates(booking, timezone)
  const position = dates.indexOf(date)
  if (dates.length < 2 || position === -1) return null
  return { index: position + 1, count: dates.length, startsToday: position === 0, endsToday: position === dates.length - 1 }
}
