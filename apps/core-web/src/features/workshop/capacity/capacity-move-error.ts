import type { TFunction } from 'i18next'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { getErrorBody, getErrorCode, getErrorStatus, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatTimeInZone } from '@/lib/format'

const HELD_PREFIX = 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST'

/** An online reservation has no order number, so its refusal names the reserved time only. */
function heldOnlineMessage(error: unknown, t: TFunction<'workshop'>, timezone: string): string | null {
  if (!getErrorCode(error)?.startsWith(HELD_PREFIX)) return null
  const { startAt, endAt } = getErrorBody(error) ?? {}
  if (typeof startAt !== 'string' || typeof endAt !== 'string') return null
  return t('capacity.move.heldOnline', {
    range: `${formatTimeInZone(startAt, timezone)}–${formatTimeInZone(endAt, timezone)}`,
  })
}

/** Toast text of a failed move: a taken bay names the order (if any) and the time (AUT-3845). */
export function moveErrorMessage(error: unknown, t: TFunction<'workshop'>, timezone: string): string {
  if (getErrorStatus(error) !== 409) return getPermissionAwareErrorMessage(error, t('capacity.move.failed'))
  return bayOccupiedMessage(error, t, timezone) ?? heldOnlineMessage(error, t, timezone) ?? t('capacity.move.occupied')
}
