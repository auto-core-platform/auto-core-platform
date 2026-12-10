import type { Dispatch, SetStateAction } from 'react'
import { VehicleLookup, useLookupApplier } from '@/components/vehicle-stock/VehicleLookup'
import type { Customer } from '@/api/types'

type PurchaseLookupForm = { seller_type: string; vin: string } & Record<string, string>

/** Offers the private seller's vehicles and takes over a known VIN into the purchase form. */
export function PurchaseVehicleLookup<T extends PurchaseLookupForm>({
  form,
  setForm,
  customer,
  disabled,
  autofill,
}: {
  form: T
  setForm: Dispatch<SetStateAction<T>>
  customer: Customer | null
  disabled: boolean
  autofill: boolean
}) {
  const onApply = useLookupApplier(setForm)
  return (
    <div className="md:col-span-2">
      <VehicleLookup
        customer={form.seller_type === 'CUSTOMER' ? customer : null}
        vin={form.vin}
        disabled={disabled}
        autofill={autofill}
        onApply={onApply}
      />
    </div>
  )
}
