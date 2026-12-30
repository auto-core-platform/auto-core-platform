import { useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth } from './api-error'
import { tyreStorageKeys } from './tyre-storage'

export type TyreSetsElsewhere = components['schemas']['TyreSetElsewhereResponseDto']
export type TyreSetElsewhereRow = components['schemas']['TyreSetElsewhereRowDto']

export type TyreSetsElsewhereParams = {
  search?: string
  id?: string
  customerId?: string
  season?: string
  status?: string
}

/** Where matching sets lie at the caller's other sites (AUT-4189); `null` asks nothing. */
export function useTyreSetsElsewhere(params: TyreSetsElsewhereParams | null) {
  return useQuery<TyreSetsElsewhere>({
    queryKey: [...tyreStorageKeys.all, 'elsewhere', params],
    enabled: params !== null,
    queryFn: () => {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params ?? {})) {
        if (value) query.set(key, value)
      }
      return fetchJsonWithAuth<TyreSetsElsewhere>(`/api/tyre-sets/elsewhere?${query}`, 'Failed to load tyre sets')
    },
  })
}
