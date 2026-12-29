import { Pencil } from 'lucide-react'
import type { TFunction } from 'i18next'

import { canUpdateWorkshopOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type OrderParty = 'customer' | 'vehicle'

export type PartyChangeContext = { openDialog: () => void }

/** "Kunde ändern" / "Fahrzeug ändern" of a work order (AUT-4030). */
export function createOrderPartyChangeAction(
  t: TFunction<'workshop'>,
  party: OrderParty,
): EntityActionDefinition<{ id: string }, PartyChangeContext> {
  return {
    id: party === 'customer' ? ids.workOrderChangeCustomer : ids.workOrderChangeVehicle,
    kind: 'run',
    label: t(party === 'customer' ? 'orderPartyChange.changeCustomer' : 'orderPartyChange.changeVehicle'),
    icon: Pencil,
    isAllowed: canUpdateWorkshopOrder,
    isEnabled: () => true,
    run: (_record, { openDialog }) => openDialog(),
  }
}
