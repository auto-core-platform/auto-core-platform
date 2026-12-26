import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { inventoryKeys } from './inventory'
import type { components } from './generated/openapi'

export type InventoryLifecycle = components['schemas']['CatalogItemLifecycleDto']
export type InventoryLifecycleChange = 'deactivate' | 'reactivate' | 'delete'

/** Remaining stock, reservations and open orders, read when a dialog asks for them. */
export function useInventoryLifecycle(itemId: string, enabled: boolean) {
  return useQuery<InventoryLifecycle>({
    queryKey: inventoryKeys.lifecycle(itemId),
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/inventory/${itemId}/lifecycle`)
      if (!response.ok) throw await parseHttpError(response)
      return response.json()
    },
  })
}

export function useChangeInventoryLifecycle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryKeys.all, 'lifecycle'],
    mutationFn: async ({ itemId, change }: { itemId: string; change: InventoryLifecycleChange }) => {
      const response =
        change === 'delete'
          ? await fetchWithAuth(`/api/inventory/${itemId}`, { method: 'DELETE' })
          : await fetchWithAuth(`/api/inventory/${itemId}/${change}`, { method: 'POST' })
      if (!response.ok) throw await parseHttpError(response)
    },
    onSuccess: (_result, { itemId, change }) => {
      void queryClient.invalidateQueries({
        queryKey: inventoryKeys.all,
        // The deleted part's own reads, still mounted on its page, would answer 404.
        predicate: (query) => change !== 'delete' || !query.queryKey.includes(itemId),
      })
    },
  })
}
