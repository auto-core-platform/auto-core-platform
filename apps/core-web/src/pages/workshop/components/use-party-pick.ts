import { useVehicle } from '@/api/vehicles'
import type { WorkshopOrder } from '@/api/types'
import type { OrderParty } from '@/features/actions/work-order-party-actions'

export type PartyPick = { id: string; label: string }

/** What the dialog says about the pick: why it cannot be saved yet, and whether customer and holder differ. */
export function usePartyPick(order: WorkshopOrder, party: OrderParty, value: PartyPick | null) {
  const vehicleId = party === 'vehicle' ? (value?.id ?? '') : order.vehicle.id
  const customerId = party === 'customer' ? value?.id : order.customer_id
  const vehicle = useVehicle(value ? vehicleId : '')
  const holderId = vehicle.data?.customer_id
  return {
    reasonKey: reasonKeyFor(party, value, vehicle.isLoading),
    notHolder: Boolean(value && customerId && holderId && holderId !== customerId),
  }
}

function reasonKeyFor(party: OrderParty, value: PartyPick | null, checking: boolean) {
  if (!value) {
    return party === 'customer' ? ('orderPartyChange.missingCustomer' as const) : ('orderPartyChange.missingVehicle' as const)
  }
  return checking ? ('orderPartyChange.checkingHolder' as const) : null
}
