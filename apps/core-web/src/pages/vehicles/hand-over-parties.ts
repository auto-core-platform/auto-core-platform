import type { VehiclePartyResponse } from '@/api/vehicles'
import { formatPartyCustomerName, formatVehiclePartyRole, type VehiclePartyRole } from './vehicle-party-model'

/** AUT-4697: these end when the car changes hands; the warranty provider stays with the car. */
const HAND_OVER_ROLES: readonly VehiclePartyRole[] = ['BILL_TO', 'LEASING', 'DRIVER']

const HOLDER_ROLES: readonly VehiclePartyRole[] = ['OWNER', 'PREVIOUS_OWNER']

/** The parties that end with a handover on `day` (`YYYY-MM-DD`) unless the user keeps them. */
export function partiesEndingOn(parties: VehiclePartyResponse[] | undefined, day: string, today: string): VehiclePartyResponse[] {
  return (parties ?? []).filter((party) => {
    if (!party.is_active || !HAND_OVER_ROLES.includes(party.role)) return false
    const from = party.valid_from?.slice(0, 10) ?? null
    return from === null || from < day || (from === day && day === today)
  })
}

export function formatHandOverParty(party: VehiclePartyResponse): string {
  return `${formatPartyCustomerName(party.customer)} (${formatVehiclePartyRole(party.role)})`
}

/**
 * The server ends nothing when a car that is not stock gets the first holder it ever had: nobody is replaced. A
 * holder who was removed earlier still counts.
 */
export function isFirstHolder(
  vehicle: { customer?: unknown; inventory_role?: string | null },
  parties: VehiclePartyResponse[] | undefined,
): boolean {
  if (vehicle.customer || vehicle.inventory_role !== 'CUSTOMER') return false
  return !(parties ?? []).some((party) => HOLDER_ROLES.includes(party.role))
}
