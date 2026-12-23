import { useState } from 'react'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import type { Customer } from '@/api/types'
import { useBuyerBlock } from './buyer-block'
import { useReservedBuyerPrefill } from './reserved-customer'

/** The buyer of a vehicle sale: the chosen customer, prefilled from a reservation, and whether they are blocked. */
export function useVehicleSaleBuyer(
  existing: VehicleSale | undefined,
  vehicle: VehicleStockDetail | undefined,
  canUpdate: boolean,
  setBuyerIsConsumer: (isConsumer: boolean) => void,
  changeBuyerIsConsumer: (isConsumer: boolean) => void,
) {
  const [customer, setCustomer] = useState<Customer | null>(null)
  useReservedBuyerPrefill(existing, vehicle, setCustomer, setBuyerIsConsumer)

  const selectCustomer = (nextCustomer: Customer | null) => {
    setCustomer(nextCustomer)
    if (nextCustomer) changeBuyerIsConsumer(nextCustomer.type === 'PRIVATE')
  }

  const customerId = customer?.id || existing?.customer_id || ''
  // Only an editable draft can still be invoiced, so only there is the block read.
  const buyerBlock = useBuyerBlock(customerId, canUpdate && (existing?.status ?? 'DRAFT') === 'DRAFT')

  return { customer, setCustomer, selectCustomer, customerId, buyerBlock }
}
