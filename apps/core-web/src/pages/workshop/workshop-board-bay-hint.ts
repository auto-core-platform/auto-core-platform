import type { TFunction } from 'i18next'
import type { BoardAssignmentTarget } from '@/api/workshop'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

/** For a move onto a bay that is booked later today: from when (AUT-3749). */
export function bayBookedHint(
  t: TFunction<'workshop'>,
  target: BoardAssignmentTarget | null,
  updated: { bayNextBookedAt?: string | null } | undefined,
): string | undefined {
  const bookedAt = updated?.bayNextBookedAt
  if (target?.kind !== 'bay' || !target.label || !bookedAt) return undefined
  const time = formatTimeInZone(bookedAt, DEFAULT_TIME_ZONE)
  return time ? t('board.bayBookedFrom', { bay: target.label, time }) : undefined
}
