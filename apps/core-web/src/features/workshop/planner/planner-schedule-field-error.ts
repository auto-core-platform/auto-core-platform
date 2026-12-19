import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

/** Server codes about the time fields: they show next to the fields, the sheet and its input stay (AUT-2514). */
const SCHEDULE_FIELD_ERROR_CODES = new Set([
  'WORKSHOP_DATE_OUT_OF_RANGE',
  'WORKSHOP_DURATION_TOO_LONG',
  'WORKSHOP_SCHEDULE_END_BEFORE_START',
])

/** The localized message when the failure belongs to the start/end fields, else null. */
export function scheduleFieldErrorMessage(error: unknown, fallback: string): string | null {
  const code = getErrorCode(error)
  return code && SCHEDULE_FIELD_ERROR_CODES.has(code) ? getErrorMessage(error, fallback) : null
}
