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

/** A missing break needs its return; a Kommen missing on a past day needs its Gehen. */
export function needsEndTime(draft: AttendanceRequestDraft, timezone: string): boolean {
  if (draft.eventId !== '') return false
  if (draft.type === 'CLOCK_IN') return draft.day < todayInZone(timezone)
  return draft.type === 'PAUSE' || draft.type === 'DOCTOR'
}

export type AttendanceRequestBlock = 'time' | 'endTime' | 'endOrder' | 'future' | 'reason'

/** Why the request cannot be sent yet; `null` when it can. */
export function requestBlockReason(draft: AttendanceRequestDraft, timezone: string): AttendanceRequestBlock | null {
  if (!toOccurredAt(timezone, draft.day, draft.time)) return 'time'
  const withEnd = needsEndTime(draft, timezone)
  if (withEnd && !toOccurredAt(timezone, draft.day, draft.endTime)) return 'endTime'
  if (withEnd && draft.endTime <= draft.time) return 'endOrder'
  if (isOccurredAtInFuture(timezone, draft.day, withEnd ? draft.endTime : draft.time)) return 'future'
  return draft.reason.trim() ? null : 'reason'
}

export function toRequestPayload(draft: AttendanceRequestDraft, timezone: string): CreateAttendanceRequestPayload {
  return {
    ...(draft.eventId
      ? { eventId: draft.eventId }
      : { type: draft.type as CreateAttendanceRequestPayload['type'] }),
    occurredAt: toOccurredAt(timezone, draft.day, draft.time) ?? '',
    ...(needsEndTime(draft, timezone) ? { endsAt: toOccurredAt(timezone, draft.day, draft.endTime) ?? '' } : {}),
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
