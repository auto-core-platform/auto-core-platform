import type { AcceptBookingRequestPayload, BookingRequestMatch } from '@/api/online-booking'

export type CustomerSelection = { kind: 'existing'; id: string; name: string } | { kind: 'new' } | null
export type VehicleSelection = { kind: 'existing'; id: string; label: string } | { kind: 'new' } | null

export type AcceptSelection = { customer: CustomerSelection; vehicle: VehicleSelection; company?: boolean }

export function customerName(customer: { firstName: string; lastName: string }): string {
  return `${customer.firstName} ${customer.lastName}`.trim()
}

/**
 * What the dialog starts with. An exact e-mail match and a known vehicle are preselected; candidates and a
 * vehicle of another owner stay open so staff decide. "New" is preselected only when nothing matches at all.
 */
export function initialSelection(match: BookingRequestMatch): AcceptSelection {
  const customer: CustomerSelection = match.customer
    ? { kind: 'existing', id: match.customer.id, name: customerName(match.customer) }
    : match.customerStatus === 'NEW'
      ? { kind: 'new' }
      : null
  const vehicle: VehicleSelection =
    match.vehicle && match.vehicleStatus === 'KNOWN'
      ? { kind: 'existing', id: match.vehicle.id, label: match.vehicle.plate ?? match.vehicle.id }
      : match.vehicleStatus === 'NEW'
        ? { kind: 'new' }
        : null
  return { customer, vehicle }
}

export function isSelectionComplete(selection: AcceptSelection): boolean {
  return selection.customer !== null && selection.vehicle !== null
}

/** The IDs staff chose land in the request; a new customer is only created on the explicit flag. */
export function buildAcceptPayload(selection: AcceptSelection): AcceptBookingRequestPayload {
  const payload: AcceptBookingRequestPayload = {}
  if (selection.customer?.kind === 'existing') payload.customerId = selection.customer.id
  if (selection.customer?.kind === 'new') payload.createCustomer = true
  if (selection.customer?.kind === 'new' && selection.company) payload.newCustomerCompany = true
  if (selection.vehicle?.kind === 'existing') payload.vehicleId = selection.vehicle.id
  return payload
}
