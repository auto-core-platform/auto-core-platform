import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { VehicleSale } from '@/api/vehicle-stock'
import type { Customer } from '@/api/types'
import { customerFromSale, storedSaleFormValues, type VehicleSaleFormValues } from './vehicle-sale-draft'
import { storedContractValues, type VehicleSaleContractValues } from './vehicle-sale-contract-form'

type Setters = { [K in keyof VehicleSaleFormValues as `set${Capitalize<K>}`]: (value: VehicleSaleFormValues[K]) => void } & {
  setCustomer: Dispatch<SetStateAction<Customer | null>>
  setContract: Dispatch<SetStateAction<VehicleSaleContractValues>>
  /** The seller keeps its own state and hydration. */
  adoptSellerSale: (saleId: string) => void
}

/** Fills the sale form once per stored sale. Returns the call for a sale the page created from the form itself. */
export function useVehicleSaleHydration(
  existing: VehicleSale | undefined,
  {
    setSalePrice,
    setContractDate,
    setHandoverDate,
    setBuyerIsConsumer,
    setShorteningNegotiated,
    setWarrantyNote,
    setGarantieMonthsInput,
    setGarantieTerms,
    setContract,
    setCustomer,
    adoptSellerSale,
  }: Setters,
) {
  const hydratedSaleId = useRef<string | null>(null)

  useEffect(() => {
    if (!existing || hydratedSaleId.current === existing.id) return
    hydratedSaleId.current = existing.id
    const stored = storedSaleFormValues(existing)
    setSalePrice(stored.salePrice)
    setContractDate(stored.contractDate)
    setHandoverDate(stored.handoverDate)
    setBuyerIsConsumer(stored.buyerIsConsumer)
    setShorteningNegotiated(stored.shorteningNegotiated)
    setWarrantyNote(stored.warrantyNote)
    setGarantieMonthsInput(stored.garantieMonthsInput)
    setGarantieTerms(stored.garantieTerms)
    setContract(storedContractValues(existing))
    if (existing.customer) setCustomer(customerFromSale(existing.customer))
  }, [
    existing,
    setSalePrice,
    setContractDate,
    setHandoverDate,
    setBuyerIsConsumer,
    setShorteningNegotiated,
    setWarrantyNote,
    setGarantieMonthsInput,
    setGarantieTerms,
    setContract,
    setCustomer,
  ])

  /** Keeps every field as typed instead of hydrating from the server's answer for this sale. */
  return useCallback(
    (saleId: string) => {
      hydratedSaleId.current = saleId
      adoptSellerSale(saleId)
    },
    [adoptSellerSale],
  )
}
