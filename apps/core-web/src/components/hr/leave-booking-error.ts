import { normalizeApiError } from '@/api/api-error'
import { formatIsoDateOnlyLocalized, formatNumber } from '@/lib/format/display'
import { i18n } from '@/lib/i18n'

const DATE_PARAMS = ['startOn', 'endOn', 'date', 'hiredOn'] as const
const HOUR_PARAMS = ['requestedHours', 'remainingHours'] as const

/** Locale-formatted values for the leave error copy: dates as the app shows them, hours with the locale's decimal sign. */
export function leaveErrorInterpolation(error: unknown): Record<string, string> {
  const params = normalizeApiError(error)?.params ?? {}
  const out: Record<string, string> = {}
  for (const key of DATE_PARAMS) {
    if (params[key]) out[key] = formatIsoDateOnlyLocalized(params[key], i18n.language)
  }
  for (const key of HOUR_PARAMS) {
    if (params[key]) out[key] = formatNumber(Number(params[key]))
  }
  return out
}
