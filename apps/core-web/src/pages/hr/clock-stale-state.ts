import type { TFunction } from 'i18next'

import { getErrorBody, getErrorCode } from '@/lib/error-utils'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { formatTimeInZone } from '@/lib/format'

export const INVALID_TRANSITION_CODE = 'HR_ATTENDANCE_INVALID_TRANSITION'

/**
 * AUT-1380: a stale punch names the person and the state that is actually current,
 * e.g. "Sabine Kern: Eingestempelt (seit 07:12)". Returns null for any other error.
 */
export function staleStateMessage(
  t: TFunction<'hr'>,
  error: unknown,
  timezone: string,
): string | null {
  if (getErrorCode(error) !== INVALID_TRANSITION_CODE) return null

  const body = getErrorBody(error)
  const name = typeof body?.employeeName === 'string' ? body.employeeName : ''
  const state = typeof body?.currentState === 'string' ? body.currentState : ''
  const since = typeof body?.since === 'string' && body.since ? body.since : ''
  if (!name || !state) return null

  const time = since ? formatTimeInZone(since, timezone) : null
  return time
    ? t('clock.toast.staleStateSince', { name, state: formatStatusLabel(state), time })
    : t('clock.toast.staleState', { name, state: formatStatusLabel(state) })
}
