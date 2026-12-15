import type { PublicBookingSlot } from '@/api/public-online-booking'
import {
  addLocalDays,
  formatDateLabel,
  formatIsoDatePartsLocalized,
  formatLocalDateInZone,
  formatTimeInZone,
  startOfWeekMonday,
} from '@/lib/format'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
/** The slots endpoint allows at most 8 days per call; the calendar loads 7-day chunks. */
export const SLOT_CHUNK_DAYS = 7
/**
 * The calendar shows at most four weeks from the earliest bookable instant: four calls per type, which stays far
 * below the per-IP limit of the public slots route even when many phones share one network.
 */
export const CALENDAR_MAX_DAYS = 28

export type SlotChunk = { from: string; to: string }

export type SlotRange = {
  /** Earliest bookable instant (now plus lead time). */
  from: string
  /** End of the calendar: the booking horizon or four weeks, whichever comes first. */
  to: string
  /** The 7-day windows the hook loads, in order; empty when nothing is bookable. */
  chunks: SlotChunk[]
}

/** The whole bookable window the calendar shows, cut into API-sized chunks. `now` is passed in: no clock here. */
export function slotRange(now: Date, minLeadHours: number, maxDaysAhead: number): SlotRange {
  const earliest = now.getTime() + minLeadHours * HOUR_MS
  const end = Math.min(now.getTime() + maxDaysAhead * DAY_MS, earliest + CALENDAR_MAX_DAYS * DAY_MS)
  const chunks: SlotChunk[] = []
  for (let from = earliest; from < end; from += SLOT_CHUNK_DAYS * DAY_MS) {
    chunks.push({
      from: new Date(from).toISOString(),
      to: new Date(Math.min(from + SLOT_CHUNK_DAYS * DAY_MS, end)).toISOString(),
    })
  }
  return { from: new Date(earliest).toISOString(), to: new Date(Math.max(end, earliest)).toISOString(), chunks }
}

/** All slots of the chunks as one list: sorted by start, each start time once. */
export function mergeSlots(lists: PublicBookingSlot[][]): PublicBookingSlot[] {
  const byStart = new Map<string, PublicBookingSlot>()
  for (const slot of lists.flat()) byStart.set(slot.startAt, slot)
  return [...byStart.values()].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
}

export type SlotPeriod = 'morning' | 'afternoon'

export type SlotDay = {
  key: string
  label: string
  slots: Array<{ startAt: string; label: string; period: SlotPeriod }>
}

/** Morning before 12:00 site time, afternoon from 12:00; `label` is the 24h "HH:mm" time in the site time zone. */
function slotPeriod(label: string): SlotPeriod {
  return Number(label.slice(0, 2)) < 12 ? 'morning' : 'afternoon'
}

/** Groups slots by calendar day in the site's time zone, with the labels the page shows. */
export function groupSlotsByDay(slots: PublicBookingSlot[], timezone: string): SlotDay[] {
  const days = new Map<string, SlotDay>()
  for (const slot of slots) {
    const key = formatLocalDateInZone(new Date(slot.startAt), timezone)
    const day = days.get(key) ?? {
      key,
      label: formatDateLabel(key, timezone),
      slots: [],
    }
    const label = formatTimeInZone(slot.startAt, timezone) ?? ''
    day.slots.push({
      startAt: slot.startAt,
      label,
      period: slotPeriod(label),
    })
    days.set(key, day)
  }
  return [...days.values()]
}

/** "Mon, 14 Dec 2026, 09:00" for a chosen slot. */
export function formatSlotStart(startAt: string, timezone: string): string {
  const key = formatLocalDateInZone(new Date(startAt), timezone)
  return `${formatDateLabel(key, timezone)}, ${formatTimeInZone(startAt, timezone) ?? ''}`
}

/**
 * Whole Monday-to-Sunday weeks from the week of `firstKey` to the week of `lastKey` (calendar ISO dates), so the
 * calendar grid always has seven equal columns.
 */
export function calendarWeeks(firstKey: string, lastKey: string): string[][] {
  const weeks: string[][] = []
  let cursor = startOfWeekMonday(firstKey)
  while (cursor <= lastKey) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addLocalDays(cursor, index)))
    cursor = addLocalDays(cursor, 7)
  }
  return weeks
}

/** Short and long weekday names Monday to Sunday in the UI language, e.g. "Mo." / "Montag". */
export function weekdayHeaders(language: string): Array<{ short: string; long: string }> {
  // 2024-01-01 was a Monday.
  return calendarWeeks('2024-01-01', '2024-01-01')[0].map((key) => ({
    short: formatIsoDatePartsLocalized(key, language, { weekday: 'short' }),
    long: formatIsoDatePartsLocalized(key, language, { weekday: 'long' }),
  }))
}

/** "Dez." for the inline month label on the first day of a month. */
export function formatMonthShort(key: string, language: string): string {
  return formatIsoDatePartsLocalized(key, language, { month: 'short' })
}

/** Month names of the calendar caption: ["Dezember 2026"] or ["Dezember 2026", "Jänner 2027"]. */
export function calendarMonths(firstKey: string, lastKey: string, language: string): string[] {
  const first = formatIsoDatePartsLocalized(firstKey, language, { month: 'long', year: 'numeric' })
  const last = formatIsoDatePartsLocalized(lastKey, language, { month: 'long', year: 'numeric' })
  return first === last ? [first] : [first, last]
}

/** "Mittwoch, 16. Dezember" for screen readers and the times heading. */
export function formatDayLong(key: string, language: string): string {
  return formatIsoDatePartsLocalized(key, language, { weekday: 'long', day: 'numeric', month: 'long' })
}
