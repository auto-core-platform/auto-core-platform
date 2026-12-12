import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import type {
  CatalogProviderSettings,
  UpdateCatalogProviderSettingsPayload,
} from './types'
import { fetchWithAuth } from './client'

export const catalogProviderSettingsKeys = {
  all: ['catalog-provider-settings'] as const,
  settings: () => [...catalogProviderSettingsKeys.all, 'settings'] as const,
}

export function useCatalogProviderSettings(options?: { enabled?: boolean }) {
  return useQuery<CatalogProviderSettings>({
    queryKey: catalogProviderSettingsKeys.settings(),
    enabled: options?.enabled ?? true,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/settings/catalog-providers')
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json()
    },
  })
}

export function useUpdateCatalogProviderSettings() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: UpdateCatalogProviderSettingsPayload) => {
      const response = await fetchWithAuth('/api/settings/catalog-providers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        await throwHttpError(response)
      }

      return response.json() as Promise<CatalogProviderSettings>
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: catalogProviderSettingsKeys.settings() })
    },
  })
}

export type CatalogAdapterSlot = 'identity' | 'partsAftermarket' | 'laborAftermarket'
export type IntegrationTestStatus = 'ok' | 'not_configured' | 'error'
export type CatalogProviderTestResult = {
  checks: { slot: CatalogAdapterSlot; adapterId: string | null; status: IntegrationTestStatus; code: string }[]
  checkedAt: string
}

export function useTestCatalogProviderConnection() {
  return useMutation({
    mutationKey: ['catalog-provider', 'test-connection'],
    mutationFn: async () => {
      const response = await fetchWithAuth('/api/settings/catalog-providers/test-connection', {
        method: 'POST',
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<CatalogProviderTestResult>
    },
  })
}
