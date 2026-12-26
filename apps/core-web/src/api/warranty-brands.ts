import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { warrantyClaimKeys } from './warranty-claims'

type Schemas = components['schemas']
export type WarrantyBrandSetting = Schemas['WarrantyBrandSettingResponseDto']
export type WarrantyBrandConfig = Schemas['WarrantyBrandConfigDto']
export type WarrantyFieldSetting = Schemas['WarrantyFieldSettingDto']
export type WarrantyFieldKey = WarrantyFieldSetting['key']
export type WarrantyClaimFields = Schemas['WarrantyClaimFieldsResponseDto']
export type WarrantyAnswerResult = Schemas['WarrantyAnswerImportResponseDto']
type WarrantyReadiness = Schemas['WarrantyReadinessResponseDto']

const SETTINGS_URL = '/api/workshop/warranty-settings'
const settingsKey = ['warranty-settings'] as const
const claimFieldsKey = (...claim: string[]) => [...warrantyClaimKeys.all, 'fields', ...claim] as const
const readinessKey = (orderId: string) => [...warrantyClaimKeys.all, 'readiness', orderId] as const
/** Both checks depend on tasks, mechanics, work times and photos, so they are read again on every mount. */
const ALWAYS_FRESH = { staleTime: 0, refetchOnMount: 'always' } as const
const claimUrl = (orderId: string, claimId: string) =>
  `/api/workshop/orders/${orderId}/warranty-claims/${claimId}`

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw await parseHttpError(response, fallback)
  return (await response.json()) as T
}

export function useWarrantyBrandSettings() {
  return useQuery({
    queryKey: settingsKey,
    queryFn: async () =>
      readJson<Schemas['WarrantyBrandSettingListResponseDto']>(
        await fetchWithAuth(SETTINGS_URL),
        'Failed to load warranty settings',
      ),
  })
}

export function useSaveWarrantyBrandSetting() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-setting', 'save'],
    mutationFn: async ({ brandId, config }: { brandId: number; config: WarrantyBrandConfig }) =>
      readJson<WarrantyBrandSetting>(
        await fetchWithAuth(`${SETTINGS_URL}/${brandId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config),
        }),
        'Failed to save the warranty setting',
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKey })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.all })
    },
  })
}

export function useDeleteWarrantyBrandSetting() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-setting', 'delete'],
    mutationFn: async (brandId: number) => {
      const response = await fetchWithAuth(`${SETTINGS_URL}/${brandId}`, { method: 'DELETE' })
      if (!response.ok) throw await parseHttpError(response, 'Failed to delete the warranty setting')
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKey })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.all })
    },
  })
}

/** The brand's fields of one claim. `version` is the claim's `updatedAt`, so a save reads them again. */
export function useWarrantyClaimFields(orderId: string, claimId: string, version: string) {
  return useQuery({
    queryKey: claimFieldsKey(orderId, claimId, version),
    ...ALWAYS_FRESH,
    queryFn: async () =>
      readJson<WarrantyClaimFields>(
        await fetchWithAuth(`${claimUrl(orderId, claimId)}/fields`),
        'Failed to load the brand fields',
      ),
    placeholderData: (previous) => previous,
  })
}

export function useWarrantyReadiness(orderId: string) {
  const queryClient = useQueryClient()
  // A change saved on the order page (task status, technician, mileage) can fill or open a field.
  useEffect(() => {
    if (!orderId) return undefined
    return queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return
      void queryClient.invalidateQueries({ queryKey: readinessKey(orderId) })
    })
  }, [orderId, queryClient])
  return useQuery({
    queryKey: readinessKey(orderId),
    ...ALWAYS_FRESH,
    queryFn: async () =>
      readJson<WarrantyReadiness>(
        await fetchWithAuth(`/api/workshop/orders/${orderId}/warranty-readiness`),
        'Failed to check the warranty claims',
      ),
    enabled: Boolean(orderId),
  })
}

export async function downloadWarrantyTransferFile(orderId: string, claimId: string): Promise<Blob> {
  const response = await fetchWithAuth(`${claimUrl(orderId, claimId)}/transfer-file`)
  if (!response.ok) throw await parseHttpError(response, 'Failed to create the file')
  return response.blob()
}

export function useImportWarrantyAnswers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-answer', 'import'],
    mutationFn: async ({ brandId, file }: { brandId: number; file: File }) => {
      const body = new FormData()
      body.append('brandId', String(brandId))
      body.append('file', file)
      return readJson<WarrantyAnswerResult>(
        await fetchWithAuth('/api/workshop/warranty-answers', { method: 'POST', body }),
        'Failed to read the answer file',
      )
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.all }),
  })
}
