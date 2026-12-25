import type { TFunction } from 'i18next'
import { Undo2 } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleSaleReversalContext = { onReverse: () => Promise<void> }

/** "Take vehicle back into stock" on a credit note; the page decides via `eligible` when it may run (AUT-2946). */
export function createVehicleSaleReverseAction(
  t: TFunction<'finance'>,
  eligible: boolean,
  /** A sale with a trade-in asks in its own dialog what happens to that car (AUT-4418). */
  asksInDialog = false,
): EntityActionDefinition<{ id: string }, VehicleSaleReversalContext> {
  return {
    id: ENTITY_ACTION_IDS.vehicleSaleReverse,
    kind: 'run',
    label: t('creditNotes.detail.vehicleReturn.action'),
    searchKeywords: 'rücknahme rückabwicklung bestand zurück return stock',
    icon: Undo2,
    confirm: asksInDialog
      ? undefined
      : {
          title: t('creditNotes.detail.vehicleReturn.confirmTitle'),
          description: t('creditNotes.detail.vehicleReturn.confirmDescription'),
          confirmLabel: t('creditNotes.detail.vehicleReturn.confirm'),
          cancelLabel: t('actions.cancel'),
        },
    isAllowed: (access) => can(access, 'vehicle_sale.reverse'),
    isEnabled: () => eligible,
    run: (_record, { onReverse }) => onReverse(),
  }
}
