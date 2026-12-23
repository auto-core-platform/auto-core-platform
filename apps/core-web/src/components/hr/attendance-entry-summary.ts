import type { TFunction } from 'i18next'

import type { AttendanceEvent } from '@/api/hr'
import { formatIsoDateOnlyLocalized, formatTimeInZone } from '@/lib/format/display'
import { formatAttendanceEventType, formatAttendanceSource } from '@/lib/i18n/enum-labels'
import { toLocalParts } from './attendance-entry-form'

type EntryMode = 'add' | 'correct' | 'cancel'

/** "08.12." (de) / "08/12" (en) from an ISO day, without the year. */
export function formatDayMonth(isoDay: string, language: string): string {
  const short = formatIsoDateOnlyLocalized(isoDay, language).slice(0, 5)
  return language.startsWith('en') ? short : `${short}.`
}

/** "Pause 12:00": entry type and tenant-local time. */
export function entryTypeAndTime(type: string, time: string): string {
  return `${formatAttendanceEventType(type)} ${time}`.trim()
}

/** Dialog title with the person: "Stempelung nachtragen – Sabine Kern". */
export function entryDialogTitle(t: TFunction<'hr'>, mode: EntryMode, employeeName: string | undefined): string {
  const title = t(`clock.entry.${mode}.title`)
  return employeeName ? t('clock.entry.titleFor', { title, name: employeeName }) : title
}

/** "Gehen 23:59, 08.12., Automatischer Schichtabschluss": the original entry shown when correcting or cancelling. */
export function originalEntryLine(t: TFunction<'hr'>, event: AttendanceEvent, timezone: string, language: string): string {
  const { date, time } = toLocalParts(event.occurredAt, timezone)
  return t('clock.entry.original', {
    entry: entryTypeAndTime(event.type, time),
    date: formatDayMonth(date, language),
    source: formatAttendanceSource(event.source),
  })
}

/** Success toast: "Sabine Kern: Pause 12:00 am 08.12. nachgetragen". */
export function entrySuccessMessage(
  t: TFunction<'hr'>,
  mode: EntryMode,
  employeeName: string | undefined,
  entry: { type: string; occurredAt: string | undefined; endAt?: string },
  timezone: string,
  language: string,
): string {
  if (!employeeName || !entry.occurredAt) return t(`clock.entry.${mode}.success`)
  const { date } = toLocalParts(entry.occurredAt, timezone)
  const time = [entry.occurredAt, entry.endAt]
    .flatMap((instant) => (instant ? [formatTimeInZone(instant, timezone) ?? ''] : []))
    .join('–')
  return t(`clock.entry.${mode}.successFor`, {
    name: employeeName,
    entry: entryTypeAndTime(entry.type, time),
    date: formatDayMonth(date, language),
  })
}
