import type { AcceptBookingRequestPayload, BookingRequestMatch } from '@/api/online-booking'
import { hasLegalForm } from '@/features/booking-requests/legal-form'
import { formatCustomerNameWithContact } from '@/lib/format-customer-name'

export type CustomerSelection = { kind: 'existing'; id: string; name: string } | { kind: 'new' } | null
export type VehicleSelection = { kind: 'existing'; id: string; label: string } | { kind: 'new' } | null

export type AcceptSelection = { customer: CustomerSelection; vehicle: VehicleSelection; company?: boolean; savePhone?: boolean }

/** Same rule as the server's phone key: digits only, +43 / 0043 read as a leading 0. */
function phoneKey(phone: string | null | undefined): string {
  return (phone ?? '').replace(/\D/g, '').replace(/^(00)?43(?=\d)/, '0').replace(/^00/, '')
}

/** AUT-3778: saving the number is offered for an existing customer who does not already have it (unknown counts). */
export function offersPhoneSave(requestPhone: string | null, match: BookingRequestMatch, selection: AcceptSelection): boolean {
  const chosen = selection.customer?.kind === 'existing' ? selection.customer.id : null
  if (!chosen || !phoneKey(requestPhone)) return false
  const known = [match.customer, ...match.candidates].find((customer) => customer?.id === chosen)
  return !known || phoneKey(known.phone) !== phoneKey(requestPhone)
}

export function customerName(customer: { firstName: string; lastName: string; companyName?: string | null }): string {
  // The API sends `companyName` for business customers only.
  return formatCustomerNameWithContact({ ...customer, type: customer.companyName ? 'COMPANY' : null })
}

/**
 * What the dialog starts with. An exact e-mail match and a known vehicle are preselected; candidates and a
 * vehicle of another owner stay open so staff decide. "New" is preselected only when nothing matches at all.
 * "Company" is preticked for a name with a legal form (AUT-3808); it only counts if a new customer is created.
 */
export function initialSelection(match: BookingRequestMatch, requestName = ''): AcceptSelection {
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
  return hasLegalForm(requestName) ? { customer, vehicle, company: true } : { customer, vehicle }
}

export function isSelectionComplete(selection: AcceptSelection): boolean {
  return selection.customer !== null && selection.vehicle !== null
}

/** The IDs staff chose land in the request; a new customer is only created on the explicit flag. */
export function buildAcceptPayload(selection: AcceptSelection, phoneSaveOffered = false): AcceptBookingRequestPayload {
  const payload: AcceptBookingRequestPayload = {}
  if (selection.customer?.kind === 'existing') payload.customerId = selection.customer.id
  if (selection.customer?.kind === 'new') payload.createCustomer = true
  if (selection.customer?.kind === 'new' && selection.company) payload.newCustomerCompany = true
  if (selection.vehicle?.kind === 'existing') payload.vehicleId = selection.vehicle.id
  if (phoneSaveOffered && selection.savePhone) payload.savePhoneToCustomer = true
  return payload
}
