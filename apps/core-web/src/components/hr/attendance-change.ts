import type { TFunction } from 'i18next'

import type { AttendanceEvent } from '@/api/hr'
import { formatDate, formatDateTime, formatTimeInZone } from '@/lib/format'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'

/** Old value of a corrected punch: time only on the same day, the type only when it changed too. */
function previousPunch(event: AttendanceEvent, timezone: string): string | null {
  const change = event.change
  if (!change?.previousAt) return null
  const options = { timeZone: timezone }
  const sameDay = formatDate(change.previousAt, options) === formatDate(event.occurredAt, options)
  const when = sameDay ? formatTimeInZone(change.previousAt, timezone) : formatDateTime(change.previousAt, options)
  const type = change.previousType && change.previousType !== event.type ? `${formatAttendanceEventType(change.previousType)} ` : ''

  return `${type}${when}`
}

/** One line: what happened, who did it, when, and the old value (AUT-3008). */
export function describeAttendanceChange(event: AttendanceEvent, timezone: string, t: TFunction<'hr'>): string | null {
  const change = event.change
  if (!change) return null
  const at = formatDateTime(change.at, { timeZone: timezone })
  const head = change.byName
    ? t(`clock.change.by.${change.kind}`, { name: change.byName, at })
    : t(`clock.change.unnamed.${change.kind}`, { at })
  const value = previousPunch(event, timezone)

  return value ? `${head}, ${t('clock.change.previous', { value })}` : head
}
