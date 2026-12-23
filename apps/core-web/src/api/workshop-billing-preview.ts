import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

export type WorkshopBillingPreview = components['schemas']['WorkshopBillingPreviewDto']

async function fetchBillingPreview(orderId: string): Promise<WorkshopBillingPreview> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/billing-preview`)
  if (!response.ok) await throwApiResponseError(response, 'Loading the billing preview failed')
  return (await response.json()) as WorkshopBillingPreview
}

/**
 * AUT-4048: the surcharge the server will add to the invoice. Kept under the order's detail key, so order
 * invalidations refresh it; `signature` covers line edits that only patch the cached order.
 */
export function useWorkshopBillingPreview(orderId: string, signature: string, enabled: boolean) {
  return useQuery({
    queryKey: [...workshopKeys.detail(orderId), 'billing-preview', signature],
    queryFn: () => fetchBillingPreview(orderId),
    enabled: enabled && !!orderId,
    refetchOnMount: 'always',
    placeholderData: keepPreviousData,
  })
}
