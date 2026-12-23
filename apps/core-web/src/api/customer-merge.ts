import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import { customerKeys } from './customers'
import type { components } from './generated/openapi'

export type CustomerMergePreview = components['schemas']['CustomerMergePreviewDto']
export type CustomerMergeFieldSources = components['schemas']['CustomerMergeFieldSourcesDto']
export type CustomerMergeFieldGroup = keyof CustomerMergeFieldSources

export function useCustomerMergePreview(sourceId: string, targetId: string | undefined) {
  return useQuery<CustomerMergePreview>({
    queryKey: [...customerKeys.detail(sourceId), 'merge-preview', targetId],
    enabled: !!targetId,
    staleTime: 0,
    queryFn: async () => {
      const query = new URLSearchParams({ targetCustomerId: targetId ?? '' })
      const response = await fetchWithAuth(`/api/customers/${sourceId}/merge/preview?${query}`)
      if (!response.ok) await throwApiResponseError(response, 'Failed to preview the customer merge')
      return response.json()
    },
  })
}

export function useMergeCustomer(sourceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...customerKeys.all, 'merge', sourceId],
    mutationFn: async (body: components['schemas']['MergeCustomerDto']) => {
      const response = await fetchWithAuth(`/api/customers/${sourceId}/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwApiResponseError(response, 'Failed to merge customers')
    },
    // Vehicles, orders, invoices and lists all changed their customer.
    onSuccess: () => queryClient.invalidateQueries(),
  })
}
