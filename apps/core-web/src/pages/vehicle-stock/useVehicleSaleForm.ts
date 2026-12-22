import { useEffect, useMemo, useRef, useState } from 'react'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { todayInputValue } from '@/lib/date-utils'
import { useVehicleSaleBuyer } from './useVehicleSaleBuyer'
import {
  buildVehicleSaleDraftFacts,
  customerFromSale,
  storedSaleFormValues,
} from './vehicle-sale-draft'
import { useVehicleSalePrice } from './useVehicleSalePrice'
import { useVehicleSaleGarantie } from './useVehicleSaleGarantie'
import { useVehicleSaleSeller } from './useVehicleSaleSeller'

export type VehicleSaleForm = ReturnType<typeof useVehicleSaleForm>

/** Form state of a vehicle sale: the fields, their hydration from the stored sale and the buyer rules between them. */
export function useVehicleSaleForm(
  existing: VehicleSale | undefined,
  vehicleId: string,
  listingPrice: number | null = null,
  vehicle?: VehicleStockDetail,
  canUpdate = false,
) {
  const { salePrice, setSalePrice, priceFromListing } = useVehicleSalePrice(existing, listingPrice)
  const [contractDate, setContractDate] = useState(() => todayInputValue())
  const [handoverDate, setHandoverDate] = useState('')
  const [buyerIsConsumer, setBuyerIsConsumer] = useState(true)
  const [shorteningNegotiated, setShorteningNegotiated] = useState(false)
  const [warrantyNote, setWarrantyNote] = useState('')
  const { garantieMonthsInput, setGarantieMonthsInput, garantieTerms, setGarantieTerms, garantie, changeGarantieMonths } = useVehicleSaleGarantie()
  const seller = useVehicleSaleSeller(existing)
  const hydratedSaleId = useRef<string | null>(null)

  // Only a consumer buyer can agree to a shortened Gewährleistung.
  const changeBuyerIsConsumer = (isConsumer: boolean) => {
    setBuyerIsConsumer(isConsumer)
    if (!isConsumer) setShorteningNegotiated(false)
  }

  const { customer, setCustomer, selectCustomer, customerId, buyerBlock } = useVehicleSaleBuyer(
    existing,
    vehicle,
    canUpdate,
    setBuyerIsConsumer,
    changeBuyerIsConsumer,
  )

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
    if (existing.customer) setCustomer(customerFromSale(existing.customer))
  }, [existing, setCustomer, setSalePrice, setGarantieMonthsInput, setGarantieTerms])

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
    customer,
    selectCustomer,
    buyerBlock,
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
