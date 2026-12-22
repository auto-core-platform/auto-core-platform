import { useMemo, useState } from 'react'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import type { Customer } from '@/api/types'
import { todayInputValue } from '@/lib/date-utils'
import { useReservedBuyerPrefill } from './reserved-customer'
import { buildVehicleSaleDraftFacts } from './vehicle-sale-draft'
import { useVehicleSalePrice } from './useVehicleSalePrice'
import { useVehicleSaleGarantie } from './useVehicleSaleGarantie'
import { useVehicleSaleSeller } from './useVehicleSaleSeller'
import { useVehicleSaleHydration } from './useVehicleSaleHydration'

export type VehicleSaleForm = ReturnType<typeof useVehicleSaleForm>

/** Form state of a vehicle sale: the fields, their hydration from the stored sale and the buyer rules between them. */
export function useVehicleSaleForm(
  existing: VehicleSale | undefined,
  vehicleId: string,
  listingPrice: number | null = null,
  vehicle?: VehicleStockDetail,
) {
  const [customer, setCustomer] = useState<Customer | null>(null)
  const { salePrice, setSalePrice, priceFromListing } = useVehicleSalePrice(existing, listingPrice)
  const [contractDate, setContractDate] = useState(() => todayInputValue())
  const [handoverDate, setHandoverDate] = useState('')
  const [buyerIsConsumer, setBuyerIsConsumer] = useState(true)
  const [shorteningNegotiated, setShorteningNegotiated] = useState(false)
  const [warrantyNote, setWarrantyNote] = useState('')
  const { garantieMonthsInput, setGarantieMonthsInput, garantieTerms, setGarantieTerms, garantie, changeGarantieMonths } = useVehicleSaleGarantie()
  const seller = useVehicleSaleSeller(existing)
  const adoptSale = useVehicleSaleHydration(existing, {
    setSalePrice,
    setContractDate,
    setHandoverDate,
    setBuyerIsConsumer,
    setShorteningNegotiated,
    setWarrantyNote,
    setGarantieMonthsInput,
    setGarantieTerms,
    setCustomer,
    adoptSellerSale: seller.adoptSale,
  })

  // Only a consumer buyer can agree to a shortened Gewährleistung.
  const changeBuyerIsConsumer = (isConsumer: boolean) => {
    setBuyerIsConsumer(isConsumer)
    if (!isConsumer) setShorteningNegotiated(false)
  }

  useReservedBuyerPrefill(existing, vehicle, setCustomer, setBuyerIsConsumer)

  const selectCustomer = (nextCustomer: Customer | null) => {
    setCustomer(nextCustomer)
    if (nextCustomer) changeBuyerIsConsumer(nextCustomer.type === 'PRIVATE')
  }

  const customerId = customer?.id || existing?.customer_id || ''
  const priceNumber = Number(salePrice)
  const facts = useMemo(() => buildVehicleSaleDraftFacts({
    vehicleId,
    customerId,
    sellerEmployeeId: seller.sellerId,
    salePrice: priceNumber,
    contractDate,
    handoverDate,
    buyerIsConsumer,
    shorteningNegotiated,
    warrantyNote,
    garantieMonths: garantie.value,
    garantieTerms,
  }), [vehicleId, customerId, seller.sellerId, priceNumber, contractDate, handoverDate, buyerIsConsumer, shorteningNegotiated, warrantyNote, garantie.value, garantieTerms])

  return {
    adoptSale,
    customer,
    selectCustomer,
    seller,
    salePrice,
    setSalePrice,
    priceFromListing,
    priceNumber,
    contractDate,
    setContractDate,
    handoverDate,
    setHandoverDate,
    buyerIsConsumer,
    changeBuyerIsConsumer,
    shorteningNegotiated,
    setShorteningNegotiated,
    warrantyNote,
    setWarrantyNote,
    garantieMonthsInput,
    changeGarantieMonths,
    garantie,
    garantieTerms,
    setGarantieTerms,
    facts,
    /** Vehicle, buyer and price are set, so the sale can be saved. */
    hasRequiredFacts: Boolean(vehicleId && customerId && priceNumber),
  }
}
