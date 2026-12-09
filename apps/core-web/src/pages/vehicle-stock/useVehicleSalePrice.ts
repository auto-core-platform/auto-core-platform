import { useCallback, useEffect, useRef, useState } from 'react'
import type { VehicleSale } from '@/api/vehicle-stock'
import { useVehicleListing } from '@/api/vehicle-listing'
import { listingGrossPrice } from './vehicle-sale-price-insight'

/** Gross listing price of the vehicle, only for a new sale (a stored sale keeps its own price). */
export function useNewSaleListingPrice(vehicleId: string, routeSaleId: string): number | null {
  // An empty id keeps the query disabled: a stored sale never requests the listing.
  const { data: listing } = useVehicleListing(routeSaleId === 'new' ? vehicleId : '')
  return listingGrossPrice(listing)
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
