import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

export type PurchaseInvoiceSummary = components['schemas']['PurchaseInvoiceSummaryResponseDto']

/** Open, overdue and due-in-7-days sums of posted bills, aggregated by the API (AUT-1531). */
export function usePurchaseInvoiceSummary(filters: { vendorId?: string; search?: string }) {
  return useQuery<PurchaseInvoiceSummary>({
    queryKey: purchaseInvoiceKeys.summary(filters),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const searchParams = new URLSearchParams()
      if (filters.vendorId) searchParams.append('vendorId', filters.vendorId)
      if (filters.search) searchParams.append('search', filters.search)
      const response = await fetchWithAuth(`/api/purchase-invoices/summary?${searchParams.toString()}`)
      if (!response.ok) throw new Error('Failed to fetch purchase invoice summary')
      return response.json()
    },
  })
}
