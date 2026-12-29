import { useSearchParams } from 'react-router-dom'

import { useWorkshopStagedBoxes } from '@/api/workshop'
import { formatToteLabel, TOTE_SLIP_MECHANIC_PARAM, TOTE_SLIP_TOTE_PARAM } from './tote-slip'

/** Mechanic and box of a slip: from the URL, else (opened from the order page) from the staged boxes. */
export function useToteSlipLabels(orderId: string): { mechanic: string | null; tote: string | null } {
  const [searchParams] = useSearchParams()
  const mechanic = searchParams.get(TOTE_SLIP_MECHANIC_PARAM)
  const tote = searchParams.get(TOTE_SLIP_TOTE_PARAM)
  const { data } = useWorkshopStagedBoxes(!tote)
  const box = tote ? undefined : data?.data.find((entry) => entry.orderId === orderId)
  return {
    mechanic: mechanic ?? box?.mechanicName ?? null,
    tote: tote ?? (box ? formatToteLabel(box.toteCode, box.toteName) : null),
  }
}
