import { useCallback, useMemo, useState } from 'react'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { todayInputValue } from '@/lib/date-utils'
import { useVehicleSaleBuyer } from './useVehicleSaleBuyer'
import { buildVehicleSaleDraftFacts, isWarrantyExcludable } from './vehicle-sale-draft'
import { EMPTY_CONTRACT_VALUES, type VehicleSaleContractValues } from './vehicle-sale-contract-form'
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
  const [contract, setContract] = useState(EMPTY_CONTRACT_VALUES)
  const changeContract = useCallback(
    (changes: Partial<VehicleSaleContractValues>) => setContract((current) => ({ ...current, ...changes })),
    [],
  )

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

  const adoptSale = useVehicleSaleHydration(existing, {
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
    adoptSellerSale: seller.adoptSale,
  })

  const priceNumber = Number(salePrice)
  const warrantyExcludable = isWarrantyExcludable(customer?.type, buyerIsConsumer)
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
    contract,
    warrantyExcludable,
  }), [vehicleId, customerId, seller.sellerId, priceNumber, contractDate, handoverDate, buyerIsConsumer, shorteningNegotiated, warrantyNote, garantie.value, garantieTerms, contract, warrantyExcludable])

  return {
    adoptSale,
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
    contract,
    changeContract,
    warrantyExcludable,
    facts,
    /** Vehicle, buyer and price are set, so the sale can be saved. */
    hasRequiredFacts: Boolean(vehicleId && customerId && priceNumber),
  }
}
