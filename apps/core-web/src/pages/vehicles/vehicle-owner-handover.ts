import { getErrorCode } from '@/lib/error-utils'
import { localIsoDate } from '@/pages/reports/workshop-kpi-format'

type HandOverDayError = 'dateInFuture' | 'dateBeforeOwnerStart' | 'dateOnlyToday'
export type HandOverDayErrorKey = HandOverDayError | 'dateRequired'

/** Maps a rejected hand-over day from the API to the field error it belongs to, or null for other errors. */
export function handOverDayErrorKey(error: unknown): HandOverDayError | null {
  const code = getErrorCode(error)
  if (code === 'VEHICLE_PARTY_FUTURE_START_UNSUPPORTED') return 'dateInFuture'
  if (code === 'VEHICLE_PARTY_INTERVAL_INVALID') return 'dateBeforeOwnerStart'
  return null
}

/** Field-level check of the "valid from" day; returns the i18n key suffix of the error, or null. */
export function validateHandOverDay(
  day: string,
  today: string,
  ownerStart: string | null,
): HandOverDayErrorKey | null {
  if (!day) return 'dateRequired'
  if (day > today) return 'dateInFuture'
  // An owner assigned today can only be corrected today; no earlier day is valid.
  if (ownerStart === today && day < today) return 'dateOnlyToday'
  // An owner assigned today can still be corrected today (the API replaces that row).
  if (ownerStart && day <= ownerStart && day !== today) return 'dateBeforeOwnerStart'
  return null
}

/** Local calendar day as `YYYY-MM-DD`; the API checks the workshop day again. */
export function todayIsoDay(now: Date = new Date()): string {
  return localIsoDate(now)
}

/** Another holder is picked for today and replaces the one assigned today (the API corrects that row, so no "until today" period exists). */
export function replacesHolderToday(
  unchanged: boolean,
  ownerStart: string | null,
  validFrom: string,
  hasSelection: boolean,
  ownerIsManual: boolean,
): boolean {
  const today = todayIsoDay()
  return !unchanged && hasSelection && ownerIsManual && ownerStart === today && validFrom === today
}
