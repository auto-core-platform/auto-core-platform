import { PackageCheck } from 'lucide-react'

import { canCreatePartsReservation } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

type PartsShortagePaletteState = { label: string; entries: readonly { lineItemId: string; label: string }[] }

type PartsShortageRunContext = { reserve: (lineItemId: string) => void }

export function partsShortageReserveActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.partsShortageReserve}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Reservieren": pick one shortage line that free stock covers and reserve it from the shelf (AUT-2763). */
export function createPartsShortageReserveAction(
  state: PartsShortagePaletteState,
): EntityActionDefinition<Record<string, never>, PartsShortageRunContext> {
  return {
    id: ENTITY_ACTION_IDS.partsShortageReserve,
    kind: 'run',
    label: state.label,
    icon: PackageCheck,
    isAllowed: canCreatePartsReservation,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: partsShortageReserveActionId(entry.lineItemId),
      label: entry.label,
      icon: PackageCheck,
      run: (_record, context) => context.reserve(entry.lineItemId),
    })),
    run: () => {},
  }
}
