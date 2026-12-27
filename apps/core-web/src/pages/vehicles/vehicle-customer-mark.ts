import type { VehicleDetailResponse } from './vehicle-detail-model'

/** AUT-3638: how a document of a customer other than the holder is shown on the vehicle record. */
export type CustomerMark = {
  name?: string
  previousOwner: boolean
  hideAmount: boolean
}

type OtherCustomer = NonNullable<VehicleDetailResponse['other_customers']>[number]

/** Amounts of a previous owner, or of a customer who is no party of the vehicle today, wait for a click. */
function hidesAmount(customer: OtherCustomer): boolean {
  return customer.previous_owner || !customer.current_party
}

export function customerMarkOf(vehicle: VehicleDetailResponse, customerId: string | null | undefined): CustomerMark | null {
  if (!customerId || customerId === vehicle.customer?.id) return null
  const other = vehicle.other_customers?.find((entry) => entry.id === customerId)
  if (!other) return { previousOwner: false, hideAmount: true }
  return { name: other.name, previousOwner: other.previous_owner, hideAmount: hidesAmount(other) }
}

export function hasHiddenAmounts(vehicle: VehicleDetailResponse): boolean {
  return vehicle.other_customers?.some(hidesAmount) ?? false
}
