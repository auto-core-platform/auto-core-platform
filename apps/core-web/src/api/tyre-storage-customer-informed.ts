import { useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { tyreStorageKeys, type TyreSet } from './tyre-storage'

/** AUT-4196: stores on the set that the customer was told the tyres need replacing. */
export function useMarkCustomerInformed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tyre-sets', 'customer-informed'],
    mutationFn: async (tyreSetId: string) => {
      const response = await fetchWithAuth(`/api/tyre-sets/${tyreSetId}/customer-informed`, { method: 'POST' })
      if (!response.ok) await throwHttpError(response)
      return response.json() as Promise<TyreSet>
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all }),
  })
}
