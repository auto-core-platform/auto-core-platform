import { useQueryClient } from '@tanstack/react-query'
import { vendorDetailQuery } from '@/api/vendors'
import type { VendorPaymentTerms } from '../payment-terms'

export type LoadVendorTerms = (vendorId: string) => Promise<VendorPaymentTerms | null | undefined>

/**
 * Payment terms of exactly the supplier being saved (AUT-3255). Right after a supplier change the form still
 * holds the previous supplier, so the new one is fetched before its Skonto is calculated.
 */
export function useVendorTermsLoader(loaded: (VendorPaymentTerms & { id: string }) | undefined): LoadVendorTerms {
  const queryClient = useQueryClient()
  return async (vendorId) => {
    if (!vendorId) return null
    if (loaded?.id === vendorId) return loaded
    return queryClient.fetchQuery(vendorDetailQuery(vendorId))
  }
}
