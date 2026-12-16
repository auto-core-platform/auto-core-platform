import { useState } from 'react'

import { useCustomer } from '@/api/customers'
import { useVehicle } from '@/api/vehicles'
import { useCustomerVehicles } from '@/api/vehicle-lookup'
import { getCustomerListRowLabel, type CustomerListRow } from '@/features/actions/customer-row-actions'
import type { NewEstimatePrefill } from '@/features/workshop/new-estimate-prefill'

type PickedCustomer = { id: string; name: string } | null

/** The picked customer, or (nothing picked yet, `undefined`) the one of the entry point. */
function resolveCustomer(picked: PickedCustomer | undefined, prefill: NewEstimatePrefill, prefilledName: string) {
  if (picked === undefined) return { id: prefill.customerId ?? '', name: prefilledName }
  return { id: picked?.id ?? '', name: picked?.name ?? '' }
}

/** A vehicle is only valid for the customer it belongs to; a customer with exactly one vehicle needs no pick. */
function resolveVehicleId(vehicles: { id: string }[], wanted: string | undefined): string {
  const match = vehicles.find((vehicle) => vehicle.id === wanted)
  if (match) return match.id
  return vehicles.length === 1 ? vehicles[0].id : ''
}

/** Customer and vehicle of "Neuer Kostenvoranschlag", prefilled from the context the dialog was opened from. */
export function useNewEstimateForm(prefill: NewEstimatePrefill) {
  const [pickedCustomer, setPickedCustomer] = useState<PickedCustomer | undefined>(undefined)
  const [pickedVehicleId, setPickedVehicleId] = useState('')
  const prefilledCustomer = useCustomer<CustomerListRow>(prefill.customerId ?? '')
  const prefilledName = prefilledCustomer.data ? getCustomerListRowLabel(prefilledCustomer.data) : ''

  const customer = resolveCustomer(pickedCustomer, prefill, prefilledName)
  const { vehicles } = useCustomerVehicles(customer.id || null)
  const contextVehicleId = pickedCustomer === undefined ? prefill.vehicleId : undefined
  // AUT-2531: a vehicle of the entry point stays selectable when the customer is not its holder (hint, no block).
  const contextVehicle = useVehicle(contextVehicleId ?? '').data
  const selectable = contextVehicle && !vehicles.some((v) => v.id === contextVehicle.id) ? [...vehicles, contextVehicle] : vehicles
  const vehicleId = resolveVehicleId(selectable, pickedVehicleId || contextVehicleId)

  return {
    customerId: customer.id,
    customerName: customer.name,
    vehicles: selectable,
    vehicleId,
    pickCustomer: (next: PickedCustomer) => {
      setPickedCustomer(next)
      setPickedVehicleId('')
    },
    pickVehicle: setPickedVehicleId,
  }
}
