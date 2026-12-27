import type { TFunction } from 'i18next'
import type { MechanicTaskDetail } from '@/api/mechanic'

export type LastPause = NonNullable<MechanicTaskDetail['lastPause']>

/** The mechanic's own text where there is one, else the reason; null when the office ended the time. */
export function lastPauseReason(pause: LastPause, t: TFunction<'workshop'>): string | null {
  if (!pause.reason) return null
  return pause.note || t(`orderCard.pauseReasons.${pause.reason}`)
}
