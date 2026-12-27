import { useCallback, useEffect, useRef, useState } from 'react'
import type { VehicleSale } from '@/api/vehicle-stock'
import { useVehicleListing } from '@/api/vehicle-listing'
import { listingGrossPrice } from './vehicle-sale-price-insight'

/** Gross listing price of the vehicle; only a new sale is prefilled with it, a stored draft just compares against it. */
export function useListingPrices(vehicleId: string, routeSaleId: string, saleStatus?: VehicleSale['status']) {
  // A finished sale needs no asking price, and the listing of a sold car answers 404 (AUT-3598).
  const { data: listing } = useVehicleListing(vehicleId, routeSaleId === 'new' || saleStatus === 'DRAFT')
  const listingPrice = listingGrossPrice(listing)
  return { listingPrice, prefillPrice: routeSaleId === 'new' ? listingPrice : null }
}

/** Sale price input: a new sale starts at the listing price; typing or a stored sale wins over it. */
export function useVehicleSalePrice(existing: VehicleSale | undefined, listingPrice: number | null) {
  const [salePrice, setSalePriceValue] = useState('')
  const [priceFromListing, setPriceFromListing] = useState(false)
  const settled = useRef(false)

  useEffect(() => {
    if (existing || listingPrice == null || settled.current) return
    settled.current = true
    setPriceFromListing(true)
    setSalePriceValue(String(listingPrice))
  }, [existing, listingPrice])

  /** A user edit or the stored price: either replaces the listing prefill for good. */
  const setSalePrice = useCallback((value: string) => {
    settled.current = true
    setPriceFromListing(false)
    setSalePriceValue(value)
  }, [])

  return { salePrice, setSalePrice, priceFromListing }
}
