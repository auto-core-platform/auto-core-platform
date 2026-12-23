import { ArrowRightLeft, PackageCheck, ShoppingCart } from 'lucide-react'

import { canCreatePartsReservation, canCreatePurchaseOrder, canCreateStockTransfer } from './action-role-predicates'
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

type PartsShortageTransferState = { label: string; entries: readonly { key: string; label: string }[] }

export function partsShortageTransferActionId(key: string): string {
  return `${ENTITY_ACTION_IDS.partsShortageTransfer}.${sanitizeActionIdSegment(key)}`
}

/** "Umlagern": pick a shortage line and another site that has the part, and open the prefilled request (AUT-3545). */
export function createPartsShortageTransferAction(
  state: PartsShortageTransferState,
): EntityActionDefinition<Record<string, never>, { transfer: (key: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.partsShortageTransfer,
    kind: 'dialog',
    label: state.label,
    icon: ArrowRightLeft,
    isAllowed: canCreateStockTransfer,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: partsShortageTransferActionId(entry.key),
      label: entry.label,
      icon: ArrowRightLeft,
      run: (_record, context) => context.transfer(entry.key),
    })),
    run: () => {},
  }
}

type PartsShortageOrderState = { label: string; entries: readonly { key: string; label: string }[] }

export function partsShortageOrderActionId(key: string): string {
  return `${ENTITY_ACTION_IDS.partsShortageOrder}.${sanitizeActionIdSegment(key)}`
}

/** "Bestellen" / "Entwurf ergänzen": pick a card of the queue whose order is ready to submit (AUT-2781). */
export function createPartsShortageOrderAction(
  state: PartsShortageOrderState,
): EntityActionDefinition<Record<string, never>, { order: (key: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.partsShortageOrder,
    kind: 'run',
    label: state.label,
    icon: ShoppingCart,
    isAllowed: canCreatePurchaseOrder,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: partsShortageOrderActionId(entry.key),
      label: entry.label,
      icon: ShoppingCart,
      run: (_record, context) => context.order(entry.key),
    })),
    run: () => {},
  }
}
