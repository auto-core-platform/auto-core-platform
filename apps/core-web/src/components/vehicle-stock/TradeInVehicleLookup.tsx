import type { Dispatch, SetStateAction } from 'react'
import type { Customer } from '@/api/types'
import { VehicleLookup, useLookupApplier } from '@/components/vehicle-stock/VehicleLookup'
import type { TradeInDraft } from '@/lib/vehicle-sale-trade-in'

/** Offers the buyer's vehicles and takes over a known VIN into the trade-in draft. */
export function TradeInVehicleLookup({
  customer,
  vin,
  canEdit,
  autofill,
  setDraft,
}: {
  customer: Customer | null
  vin: string
  canEdit: boolean
  autofill: boolean
  setDraft: Dispatch<SetStateAction<TradeInDraft>>
}) {
  const onApply = useLookupApplier(setDraft)
  return <VehicleLookup customer={customer} vin={vin} disabled={!canEdit} autofill={autofill} onApply={onApply} />
}
