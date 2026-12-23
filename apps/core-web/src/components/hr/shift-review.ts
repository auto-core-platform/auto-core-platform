import type { TFunction } from 'i18next'

import type { AttendanceEvent } from '@/api/hr'

import { formatMinutes } from './team-attendance'

/** A shift somebody has to check: closed by the auto-close job, or longer than the server threshold. */
export type ShiftReview = {
  /** The entry that stands for the shift (its end where flagged). */
  anchor: AttendanceEvent
  eventIds: string[]
  reason: 'AUTO' | 'LONG'
  /** Gross length of a long shift; null when its start or end is not among the loaded events. */
  minutes: number | null
}

/** Same pairing as the server: a CLOCK_OUT ends the shift that the first CLOCK_IN before it started. */
function splitShifts(events: readonly AttendanceEvent[]): AttendanceEvent[][] {
  const sorted = events
    .filter((event) => !event.voided)
    .sort((left, right) => new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime())
  const open = new Map<string, AttendanceEvent[]>()
  const closed: AttendanceEvent[][] = []
  for (const event of sorted) {
    const shift = [...(open.get(event.employeeId) ?? []), event]
    if (event.type === 'CLOCK_OUT') {
      closed.push(shift)
      open.delete(event.employeeId)
    } else {
      open.set(event.employeeId, shift)
    }
  }
  return [...closed, ...open.values()]
}

function longShiftMinutes(shift: readonly AttendanceEvent[]): number | null {
  const start = shift[0]
  const end = shift[shift.length - 1]
  // A resume after a break is never flagged, so a flagged first CLOCK_IN is the real start.
  if (start.type !== 'CLOCK_IN' || !start.needsReview || end.type !== 'CLOCK_OUT') return null
  return Math.round((new Date(end.occurredAt).getTime() - new Date(start.occurredAt).getTime()) / 60_000)
}

function reviewOf(shift: readonly AttendanceEvent[]): ShiftReview | null {
  const flagged = shift.filter((event) => event.needsReview)
  if (flagged.length === 0) return null
  const auto = flagged.some((event) => event.source === 'AUTO_SHIFT_CLOSE')
  return {
    anchor: flagged[flagged.length - 1],
    eventIds: flagged.map((event) => event.id),
    reason: auto ? 'AUTO' : 'LONG',
    minutes: auto ? null : longShiftMinutes(shift),
  }
}

/** One entry per shift to check, newest first. */
export function findShiftReviews(events: readonly AttendanceEvent[]): ShiftReview[] {
  return splitShifts(events)
    .flatMap((shift) => reviewOf(shift) ?? [])
    .sort((left, right) => new Date(right.anchor.occurredAt).getTime() - new Date(left.anchor.occurredAt).getTime())
}

export function shiftReviewLabel(t: TFunction<'hr'>, { reason, minutes }: Pick<ShiftReview, 'reason' | 'minutes'>): string {
  if (reason === 'AUTO') return t('clock.review.reason.auto')
  if (minutes === null) return t('clock.review.reason.longUnknown')
  return t('clock.review.reason.long', { hours: formatMinutes(minutes) })
}

/** Table notes: the label of each shift to check, keyed by its anchor entry only. */
export function shiftReviewNotes(t: TFunction<'hr'>, events: readonly AttendanceEvent[]): Map<string, string> {
  return new Map(findShiftReviews(events).map((review) => [review.anchor.id, shiftReviewLabel(t, review)]))
}
