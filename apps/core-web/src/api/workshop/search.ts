import { queryOptions, useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from '../client'
import { laborKeys } from '../labor'
import type { CatalogSearchResponse, LaborOperationSearchResponse, WorkshopSearchResponse } from '../types'
import { workshopKeys } from './keys'
import { WORKSHOP_API } from './request'

const LABOR_API = '/api/labor'
const CATALOG_API = '/api/catalog'

export const catalogKeys = {
  all: ['catalog'] as const,
  search: (query: string, workshopOrderId: string) =>
    [...catalogKeys.all, 'search', query, workshopOrderId] as const,
}

export const useWorkshopSearch = (query: string) => {
  return useQuery<WorkshopSearchResponse>({
    queryKey: workshopKeys.search(query),
    queryFn: async () => {
      if (!query || query.length < 2) return { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 0, totalPages: 0 } }
      const response = await fetchWithAuth(`${WORKSHOP_API}/search?q=${encodeURIComponent(query)}`)
      if (!response.ok) throw new Error('Failed to search')
      return response.json()
    },
    enabled: query.length >= 2,
  })
}

export const useLaborSearch = (
  query: string,
  workshopOrderId: string,
  enabled = true,
) => {
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedWorkshopOrderId = workshopOrderId.trim()
  return useQuery<LaborOperationSearchResponse>({
    queryKey: laborKeys.search(normalizedQuery, normalizedWorkshopOrderId),
    queryFn: async () => {
      if (!normalizedQuery || !normalizedWorkshopOrderId) {
        return { data: [], meta: { total: 0, limit: 20 } }
      }
      const response = await fetchWithAuth(
        `${LABOR_API}/search?q=${encodeURIComponent(normalizedQuery)}&workshopOrderId=${encodeURIComponent(normalizedWorkshopOrderId)}`,
      )
      if (!response.ok) throw new Error('Failed to search labor operations')
      return response.json()
    },
    enabled: enabled && normalizedQuery.length >= 2 && !!normalizedWorkshopOrderId,
  })
}

/** Labor and parts for one text on an order. The scan queue of the task lines reads the same cache as the search field. */
export function catalogSearchQueryOptions(query: string, workshopOrderId: string) {
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedWorkshopOrderId = workshopOrderId.trim()
  return queryOptions<CatalogSearchResponse>({
    queryKey: catalogKeys.search(normalizedQuery, normalizedWorkshopOrderId),
    queryFn: async () => {
      if (!normalizedQuery || !normalizedWorkshopOrderId) {
        return { labor: [], parts: [], meta: { laborCount: 0, partCount: 0, limit: 20 } }
      }
      const response = await fetchWithAuth(
        `${CATALOG_API}/search?q=${encodeURIComponent(normalizedQuery)}&workshopOrderId=${encodeURIComponent(normalizedWorkshopOrderId)}`,
      )
      if (!response.ok) throw new Error('Failed to search catalog')
      return response.json()
    },
  })
}

export const useCatalogSearch = (query: string, workshopOrderId: string, enabled = true) =>
  useQuery({
    ...catalogSearchQueryOptions(query, workshopOrderId),
    enabled: enabled && query.trim().length >= 2 && !!workshopOrderId.trim(),
  })
