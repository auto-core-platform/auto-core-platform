import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { usePickNotFound } from './use-pick-not-found'
import { usePickTakeFromStock } from './use-pick-take-from-stock'

/** The per-line stock actions of the pick drawer: take from stock and "Nicht gefunden". */
export function usePickLineActions({
  orderId,
  open,
  isPickEligible,
  lines,
  availability,
  chosen,
}: {
  orderId: Parameters<typeof usePickTakeFromStock>[0]
  open: boolean
  isPickEligible: boolean
  lines: Parameters<typeof usePickTakeFromStock>[2] & Parameters<typeof usePickNotFound>[2]
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>
  chosen: Readonly<Record<string, string>>
}) {
  return {
    takeFromStock: usePickTakeFromStock(orderId, open, lines, availability),
    notFound: usePickNotFound(open, isPickEligible, lines, availability, chosen),
  }
}
