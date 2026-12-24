import type { AttendanceEvent } from '@/api/hr'
import type { AttendanceRequest, CreateAttendanceRequestPayload } from '@/api/hr-attendance-requests'
import { formatIsoDateOnly, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'
import { isOccurredAtInFuture, todayInZone, toOccurredAt } from './attendance-entry-form'

export type AttendanceRequestDraft = {
  day: string
  /** The wrong entry; empty when a punch is missing. */
  eventId: string
  type: string
  time: string
  endTime: string
  reason: string
}

/** The own entries of the chosen day, oldest first. */
type DayEntries = ReadonlyArray<Pick<AttendanceEvent, 'type' | 'occurredAt'>>

/** A Kommen after a Pause or Arzt is the forgotten return, not a forgotten shift. */
function endsAnAbsence(draft: AttendanceRequestDraft, timezone: string, entries: DayEntries): boolean {
  const at = toOccurredAt(timezone, draft.day, draft.time)
  if (!at) return false
  const earlier = entries.filter((entry) => Date.parse(entry.occurredAt) < Date.parse(at))
  const previous = earlier[earlier.length - 1]
  return previous?.type === 'PAUSE' || previous?.type === 'DOCTOR'
}

/** A missing break needs its return; a shift forgotten on a past day needs its Gehen. */
export function needsEndTime(draft: AttendanceRequestDraft, timezone: string, entries: DayEntries): boolean {
  if (draft.eventId !== '') return false
  if (draft.type === 'CLOCK_IN') return draft.day < todayInZone(timezone) && !endsAnAbsence(draft, timezone, entries)
  return draft.type === 'PAUSE' || draft.type === 'DOCTOR'
}

export type AttendanceRequestBlock = 'time' | 'endTime' | 'endOrder' | 'future' | 'reason'

/** Why the request cannot be sent yet; `null` when it can. */
export function requestBlockReason(draft: AttendanceRequestDraft, timezone: string, entries: DayEntries): AttendanceRequestBlock | null {
  if (!toOccurredAt(timezone, draft.day, draft.time)) return 'time'
  const withEnd = needsEndTime(draft, timezone, entries)
  if (withEnd && !toOccurredAt(timezone, draft.day, draft.endTime)) return 'endTime'
  if (withEnd && draft.endTime <= draft.time) return 'endOrder'
  if (isOccurredAtInFuture(timezone, draft.day, withEnd ? draft.endTime : draft.time)) return 'future'
  return draft.reason.trim() ? null : 'reason'
}

export function toRequestPayload(draft: AttendanceRequestDraft, timezone: string, entries: DayEntries): CreateAttendanceRequestPayload {
  return {
    ...(draft.eventId
      ? { eventId: draft.eventId }
      : { type: draft.type as CreateAttendanceRequestPayload['type'] }),
    occurredAt: toOccurredAt(timezone, draft.day, draft.time) ?? '',
    ...(needsEndTime(draft, timezone, entries) ? { endsAt: toOccurredAt(timezone, draft.day, draft.endTime) ?? '' } : {}),
    reason: draft.reason.trim(),
  }
}

/** "09.12.2026 · Pause 12:00–12:30" or "09.12.2026 · Gehen 18:00 → 16:30". */
export function requestSummary(request: AttendanceRequest, timezone: string): string {
  const time = (iso: string) => formatTimeInZone(iso, timezone) ?? '—'
  const day = formatIsoDateOnly(formatLocalDateInZone(new Date(request.occurredAt), timezone))
  let times = time(request.occurredAt)
  if (request.previousOccurredAt) times = `${time(request.previousOccurredAt)} → ${times}`
  if (request.endsAt) times = `${times}–${time(request.endsAt)}`
  return `${day} · ${formatAttendanceEventType(request.type)} ${times}`
}
