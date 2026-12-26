import type { VehiclePartyResponse } from '@/api/vehicles'
import { formatPartyCustomerName, formatVehiclePartyRole, type VehiclePartyRole } from './vehicle-party-model'

/** AUT-4697: these end when the car changes hands; the warranty provider stays with the car. */
const HAND_OVER_ROLES: readonly VehiclePartyRole[] = ['BILL_TO', 'LEASING', 'DRIVER']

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
