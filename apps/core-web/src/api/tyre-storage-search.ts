import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { fetchWithAuth } from './client'
import { tyreStorageKeys } from './tyre-storage'

export type TyreSetSearchHit = components['schemas']['TyreSetSearchHitDto']

/** Workshop-floor search by plate, rack or bin and TS number; answers without customer data (AUT-4182). */
export function useTyreSetSearch(term: string) {
  return useQuery<components['schemas']['TyreSetSearchResponseDto']>({
    queryKey: tyreStorageKeys.search(term),
    enabled: term.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/tyre-sets/search?${new URLSearchParams({ q: term }).toString()}`)
      if (!response.ok) throw new Error('Failed to search tyre sets')
      return response.json()
    },
  })
}
