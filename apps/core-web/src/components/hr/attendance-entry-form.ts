import { formatLocalDateInZone, formatTimeInZone, zonedWallClockToUtc } from '@/lib/format'

export type AttendanceEntryDraft = {
  type: string
  date: string
  time: string
  /** "Bis" of a break added in one step (AUT-3006); unused otherwise. */
  endTime: string
  reason: string
}

/** A missing Pause is added with both times in one step, so the time after it never counts as break (AUT-3006). */
export function isBreakEntry(mode: string, type: string): boolean {
  return mode === 'add' && type === 'PAUSE'
}

/** An end up to 12 h "before" the start would be a typo; further back it is a break over midnight (23:45 to 00:15). */
const OVERNIGHT_MIN_GAP_MINUTES = 12 * 60

function minutesOfDay(time: string): number {
  const match = TIME_RE.exec(time)
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN
}

/** Day on which a break that starts on `date` ends, or null when the end does not lie after the start. */
export function breakEndDate(date: string, from: string, to: string): string | null {
  const gap = minutesOfDay(to) - minutesOfDay(from)
  if (gap > 0) return date
  if (!(gap < -OVERNIGHT_MIN_GAP_MINUTES)) return null
  const next = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(next.getTime())) return null
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})$/

/** Wall-clock date and time in the tenant time zone to an ISO instant, or null when either part is incomplete. */
export function toOccurredAt(timezone: string, date: string, time: string): string | null {
  const d = DATE_RE.exec(date)
  const t = TIME_RE.exec(time)
  if (!d || !t) return null
  const instant = zonedWallClockToUtc(timezone, Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2]))
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString()
}

/** ISO instant to the date and time inputs of the tenant time zone. */
export function toLocalParts(iso: string, timezone: string): { date: string; time: string } {
  return {
    date: formatLocalDateInZone(new Date(iso), timezone),
    time: formatTimeInZone(iso, timezone) ?? '',
  }
}

/** Type an add-entry dialog starts on: what follows the employee's last entry that day (none or gone: clock in). */
export function expectedNextType(
  events: readonly { employeeId: string; type: string; occurredAt: string; voided?: boolean }[],
  employeeId: string,
): string {
  const own = events.filter((entry) => entry.employeeId === employeeId && !entry.voided)
  const last = own.reduce<(typeof own)[number] | null>((latest, entry) => (!latest || entry.occurredAt > latest.occurredAt ? entry : latest), null)
  return last?.type === 'CLOCK_IN' ? 'CLOCK_OUT' : 'CLOCK_IN'
}

export type EntryBlockReason = 'time' | 'order' | 'reason' | 'future'

/** Why the entry cannot be saved yet (first missing thing), or null when it can. */
export function entryBlockReason(draft: AttendanceEntryDraft, withTime: boolean, inFuture: boolean, isBreak = false): EntryBlockReason | null {
  if (withTime && (!draft.type || !draft.date || !draft.time || (isBreak && !draft.endTime))) return 'time'
  if (isBreak && breakEndDate(draft.date, draft.time, draft.endTime) === null) return 'order'
  if (!draft.reason.trim()) return 'reason'
  return inFuture ? 'future' : null
}

/** Same tolerance as the API (HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE): clock skew between client and server. */
const FUTURE_TOLERANCE_MS = 2 * 60 * 1000

/** True when the tenant wall-clock date and time lie beyond now plus the API tolerance. */
export function isOccurredAtInFuture(timezone: string, date: string, time: string, now: Date = new Date()): boolean {
  const iso = toOccurredAt(timezone, date, time)
  return iso !== null && new Date(iso).getTime() > now.getTime() + FUTURE_TOLERANCE_MS
}

/** Today's date in the tenant time zone, the latest day an entry can be dated. */
export function todayInZone(timezone: string, now: Date = new Date()): string {
  return formatLocalDateInZone(now, timezone)
}
