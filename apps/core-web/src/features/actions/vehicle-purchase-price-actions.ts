import type { TFunction } from 'i18next'
import { Plus } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehiclePurchasePriceContext = { openDialog: () => void }

/** "Add purchase price" on an imported car without one; opens the price dialog (AUT-4384). */
export function createVehiclePurchaseAddPriceAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<{ id: string }, VehiclePurchasePriceContext> {
  return {
    id: ENTITY_ACTION_IDS.vehiclePurchaseAddPrice,
    kind: 'run',
    label: t('purchase.opening.addPrice'),
    searchKeywords: 'einkaufspreis nachtragen anfangsbestand purchase price opening',
    icon: Plus,
    isAllowed: (access) => can(access, 'vehicle_purchase.receive'),
    isEnabled: () => true,
    run: (_record, { openDialog }) => openDialog(),
  }
}
