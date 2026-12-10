import type { VehicleListingDto } from '@/api/vehicle-listing'

export type SalePriceInsight = {
  listingPrice: number
  /** Sale price minus listing price: negative is a discount, positive a markup. */
  deviation: number
  deviationPercent: number
  /** Sale price minus cost basis. */
  margin: number
}

/** Gross price of the active listing, or null when there is none or it is not a positive number. */
export function listingGrossPrice(listing: VehicleListingDto | null | undefined): number | null {
  const raw = listing?.price_display?.price_gross_eur
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const price = Number(raw)
  return Number.isFinite(price) && price > 0 ? price : null
}

/** Live deviation from the listing price and margin over the cost basis; null until both are known. */
export function computeSalePriceInsight(
  salePrice: number,
  listingPrice: number | null,
  costBasis: number | string | null | undefined,
): SalePriceInsight | null {
  const cost = Number(costBasis)
  if (listingPrice == null || !salePrice || costBasis == null || !Number.isFinite(cost)) return null
  const deviation = salePrice - listingPrice
  return {
    listingPrice,
    deviation,
    deviationPercent: (deviation / listingPrice) * 100,
    margin: salePrice - cost,
  }
}
