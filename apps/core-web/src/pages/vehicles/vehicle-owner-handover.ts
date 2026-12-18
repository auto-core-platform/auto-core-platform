import { getErrorCode } from '@/lib/error-utils'

type HandOverDayError = 'dateInFuture' | 'dateBeforeOwnerStart'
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
  // An owner assigned today can still be corrected today (the API replaces that row).
  if (ownerStart && day <= ownerStart && day !== today) return 'dateBeforeOwnerStart'
  return null
}

/** Local calendar day as `YYYY-MM-DD`; the API checks the workshop day again. */
export function todayIsoDay(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** The holder assigned today is replaced (not ended) when another holder is picked. */
export function replacesHolderToday(unchanged: boolean, ownerStart: string | null): boolean {
  return !unchanged && ownerStart === todayIsoDay()
}
