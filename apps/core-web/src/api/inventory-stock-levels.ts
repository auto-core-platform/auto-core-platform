import { useMutation, useQueryClient } from '@tanstack/react-query'

import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { inventoryKeys } from './inventory'
import { purchaseOrderKeys } from './purchase-orders'

export type BulkStockLevelRequest = components['schemas']['BulkStockLevelDto']
export type BulkStockLevelResult = components['schemas']['BulkStockLevelResponseDto']

/** AUT-4903: stock limits of many parts at one site. With `dryRun` the server only counts what would change. */
export function useBulkStockLevels() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryKeys.all, 'stock-levels', 'bulk'],
    mutationFn: async (body: BulkStockLevelRequest): Promise<BulkStockLevelResult> => {
      const response = await fetchWithAuth('/api/inventory/stock-levels/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw await parseHttpError(response)
      return response.json()
    },
    onSuccess: (result) => {
      if (!result.applied) return
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.replenishment() })
    },
  })
}
