import { isOccurredAtInFuture, toOccurredAt } from './attendance-entry-form'

export type ShiftDraft = { date: string; from: string; to: string; reason: string; breakFrom?: string; breakTo?: string }

export type ShiftBlocker = 'fillAll' | 'order' | 'breakPair' | 'breakRange' | 'future'

/** Day "Gehen" falls on: the next one when it is earlier than "Kommen" (night shift). */
export function shiftEndDate({ date, from, to }: ShiftDraft): string {
  if (!date || !from || !to || to >= from) return date
  const next = new Date(`${date}T00:00:00.000Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

/** The optional break (AUT-3006) as instants; a time before "Kommen" belongs to the next day of a night shift. */
export function shiftBreaks(draft: ShiftDraft, timezone: string): { startAt: string; endAt: string }[] | undefined {
  const instant = (time: string) => toOccurredAt(timezone, time < draft.from ? shiftEndDate(draft) : draft.date, time)
  const startAt = instant(draft.breakFrom ?? '')
  const endAt = instant(draft.breakTo ?? '')
  return startAt && endAt ? [{ startAt, endAt }] : undefined
}

/** Both break times or none, and the break lies inside the shift. */
function breakBlocker(draft: ShiftDraft, timezone: string): 'breakPair' | 'breakRange' | null {
  if (!draft.breakFrom && !draft.breakTo) return null
  const pause = shiftBreaks(draft, timezone)?.[0]
  if (!pause) return 'breakPair'
  const clockIn = toOccurredAt(timezone, draft.date, draft.from) ?? ''
  const clockOut = toOccurredAt(timezone, shiftEndDate(draft), draft.to) ?? ''
  return pause.startAt > clockIn && pause.endAt > pause.startAt && pause.endAt < clockOut ? null : 'breakRange'
}

/** Why the submit button is disabled, as a message key; null when the draft can be sent. */
export function shiftBlocker(draft: ShiftDraft, timezone: string): ShiftBlocker | null {
  if (!draft.date || !draft.from || !draft.to || !draft.reason.trim()) return 'fillAll'
  if (draft.to === draft.from) return 'order'
  return breakBlocker(draft, timezone) ?? (isOccurredAtInFuture(timezone, shiftEndDate(draft), draft.to) ? 'future' : null)
}

/** Real minutes between "Kommen" and "Gehen" (DST aware); null while incomplete or both times are equal. */
export function shiftMinutes(draft: ShiftDraft, timezone: string): number | null {
  const start = toOccurredAt(timezone, draft.date, draft.from)
  const end = toOccurredAt(timezone, shiftEndDate(draft), draft.to)
  if (!start || !end) return null
  const minutes = Math.round((Date.parse(end) - Date.parse(start)) / 60_000)
  return minutes > 0 ? minutes : null
}
