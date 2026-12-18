import type { components } from '@/api/generated/openapi'
import type { Customer } from '@/api/types'
import type { VehiclePartyResponse } from '@/api/vehicles'
import { translateEnum } from '@/lib/i18n/enum-labels'

export type VehiclePartyRole = components['schemas']['VehiclePartyRole']

export const VEHICLE_PARTY_ROLES: VehiclePartyRole[] = [
  'OWNER',
  'DRIVER',
  'USER',
  'BILL_TO',
  'LEASING',
  'INSURANCE',
  'WARRANTY_PROVIDER',
  'SERVICE_CONTRACT',
  'PREVIOUS_OWNER',
]

/** Roles that can be added or ended under Beteiligte; the Halter is changed via "Halter wechseln", PREVIOUS_OWNER needs an end date. */
export const MANUAL_PARTY_ROLES: VehiclePartyRole[] = VEHICLE_PARTY_ROLES.filter((role) => role !== 'OWNER' && role !== 'PREVIOUS_OWNER')

/** An active Halter row is ended only by changing the Halter. */
export function canEndVehicleParty(party: VehiclePartyResponse): boolean {
  return party.role !== 'OWNER'
}

export { canManageVehicleParties } from '@/features/actions/action-role-predicates'

export function formatVehiclePartyRole(role: VehiclePartyRole): string {
  return translateEnum('vehiclePartyRole', role)
}

export function splitVehicleParties(parties: VehiclePartyResponse[]) {
  return {
    active: parties.filter((party) => party.is_active),
    history: parties.filter((party) => !party.is_active),
  }
}

/** The OWNER party that is active today, if any. */
export function findActiveOwner(parties: VehiclePartyResponse[] | undefined): VehiclePartyResponse | undefined {
  return parties?.find((party) => party.is_active && party.role === 'OWNER')
}

/** The vehicle's customer is shown in the info card, so an active OWNER row for the same person adds only a repeated name. */
export function omitOwnerSameAsCustomer(
  parties: VehiclePartyResponse[],
  vehicleCustomer: Customer | null | undefined,
): VehiclePartyResponse[] {
  if (!vehicleCustomer) return parties
  return parties.filter((party) => !(party.role === 'OWNER' && party.customer.id === vehicleCustomer.id))
}

export function formatPartyCustomerName(customer: VehiclePartyResponse['customer']): string {
  if (customer.type === 'COMPANY' && customer.company_name) {
    return customer.company_name
  }
  return `${customer.first_name} ${customer.last_name}`.trim()
}

/** True when the parties card would be empty: nothing to list, no load error and no add action. */
export function isPartiesCardEmpty(state: {
  canManage: boolean
  isError: boolean
  activeCount: number
  historyCount: number
}): boolean {
  return !state.canManage && !state.isError && state.activeCount === 0 && state.historyCount === 0
}
