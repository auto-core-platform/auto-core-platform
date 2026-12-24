import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'
import { fetchJsonWithAuth } from './api-error'
import { fetchWithAuth } from './client'
import { tyreStorageKeys, type TyreSet } from './tyre-storage'

export type TyreDisposal = components['schemas']['TyreDisposalResponseDto']
export type TyreDisposalRecord = components['schemas']['TyreDisposalRecordDto']
export type TyreSetDocument = components['schemas']['TyreSetDocumentResponseDto']
export type DisposeTyreSetBody = components['schemas']['DisposeTyreSetDto']
export type TyreDisposalStep = 'complete' | 'objection' | 'revert'

async function post<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetchWithAuth(url, { method: 'POST', ...init })
  if (!response.ok) await throwHttpError(response, i18n.t('inventory:tyreStorage.disposal.failed'))
  return response.json() as Promise<T>
}

/** Consent record and documents of a set. Desk roles only, so the caller gates `enabled`. */
export function useTyreDisposal(tyreSetId: string, enabled: boolean) {
  return useQuery<TyreDisposal>({
    queryKey: tyreStorageKeys.disposal(tyreSetId),
    enabled,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<TyreDisposal>(
        `/api/tyre-sets/${tyreSetId}/disposal`,
        i18n.t('inventory:tyreStorage.disposal.loadFailed'),
        { signal },
      ),
  })
}

function useInvalidateTyreSets() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
}

export function useDisposeTyreSet(tyreSetId: string) {
  return useMutation({
    mutationKey: ['tyre-sets', 'disposal', 'dispose'],
    retry: false,
    mutationFn: (body: DisposeTyreSetBody) =>
      post<TyreSet>(`/api/tyre-sets/${tyreSetId}/dispose`, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: useInvalidateTyreSets(),
  })
}

export function useTyreDisposalStep(tyreSetId: string) {
  return useMutation({
    mutationKey: ['tyre-sets', 'disposal', 'step'],
    retry: false,
    mutationFn: (step: TyreDisposalStep) => post<TyreSet>(`/api/tyre-sets/${tyreSetId}/disposal/${step}`, {}),
    onSuccess: useInvalidateTyreSets(),
  })
}

export function useUploadTyreSetDocument(tyreSetId: string) {
  return useMutation({
    mutationKey: ['tyre-sets', 'disposal', 'document'],
    retry: false,
    mutationFn: (input: { file: File; kind: TyreSetDocument['kind'] }) => {
      const form = new FormData()
      form.append('kind', input.kind)
      form.append('file', input.file)
      return post<TyreSetDocument>(`/api/tyre-sets/${tyreSetId}/documents`, { body: form })
    },
    onSuccess: useInvalidateTyreSets(),
  })
}
