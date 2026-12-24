import type { TFunction } from 'i18next'
import { Undo2 } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehiclePurchaseReversalContext = { openDialog: () => void }

/** "Cancel purchase" on a received purchase; opens the reason dialog (AUT-3576). */
export function createVehiclePurchaseReverseAction(
  t: TFunction<'vehicleStock'>,
  eligible: boolean,
): EntityActionDefinition<{ id: string }, VehiclePurchaseReversalContext> {
  return {
    id: ENTITY_ACTION_IDS.vehiclePurchaseReverse,
    kind: 'run',
    label: t('purchase.reversal.action'),
    searchKeywords: 'storno stornieren korrigieren ankauf cancel correct purchase',
    icon: Undo2,
    isAllowed: (access) => can(access, 'vehicle_purchase.reverse'),
    isEnabled: () => eligible,
    whenUnavailable: 'disable',
    run: (_record, { openDialog }) => openDialog(),
  }
}
