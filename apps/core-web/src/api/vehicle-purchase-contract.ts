import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { triggerBlobDownload } from '@/lib/download'
import { fetchWithAuth } from './client'
import { purchaseContractKey } from './vehicle-stock'
import { vehiclePayableKeys } from './vehicle-payables'
import type { components } from './generated/openapi'

export type PurchaseContractState = components['schemas']['PurchaseContractStateDto']
export type SavePurchaseContractDetails = components['schemas']['SavePurchaseContractDetailsDto']
export type PurchaseContractText = components['schemas']['PurchaseContractTextDto']

const keys = {
  state: purchaseContractKey,
  text: () => ['vehicle-purchase-contract', 'text'] as const,
}

const base = (purchaseId: string) => `/api/vehicle-purchases/${encodeURIComponent(purchaseId)}/purchase-contract`

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) await throwHttpError(response, fallback)
  return response.json() as Promise<T>
}

export function usePurchaseContract(purchaseId: string, enabled = true) {
  return useQuery({
    queryKey: keys.state(purchaseId),
    queryFn: async () =>
      readJson<PurchaseContractState>(await fetchWithAuth(base(purchaseId)), i18n.t('vehicleStock:purchaseContract.loadFailed')),
    enabled: enabled && purchaseId !== '',
    // The purchase form autosaves next to this card, so "changed since" must not come from an old answer.
    staleTime: 0,
  })
}

async function putDetails(purchaseId: string, details: SavePurchaseContractDetails) {
  const response = await fetchWithAuth(`${base(purchaseId)}/details`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
  return readJson<PurchaseContractState>(response, i18n.t('vehicleStock:purchaseContract.saveFailed'))
}

/** Stores the answers of the seller as they are filled in; a declared loan reaches the car's payable. */
export function useSavePurchaseContractDetails() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['vehicle-purchase-contract', 'save-details'],
    mutationFn: ({ purchaseId, details }: { purchaseId: string; details: SavePurchaseContractDetails }) =>
      putDetails(purchaseId, details),
    onSuccess: (state, { purchaseId }) => {
      queryClient.setQueryData(keys.state(purchaseId), state)
      void queryClient.invalidateQueries({ queryKey: vehiclePayableKeys.all })
    },
  })
}

/** Saves the declarations of the seller and prints the purchase as a new contract version. */
export function useCreatePurchaseContract(purchaseId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['vehicle-purchase-contract', 'create'],
    mutationFn: async (details: SavePurchaseContractDetails) => {
      await putDetails(purchaseId, details)
      return readJson<PurchaseContractState>(
        await fetchWithAuth(`${base(purchaseId)}/versions`, { method: 'POST' }),
        i18n.t('vehicleStock:purchaseContract.createFailed'),
      )
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.state(purchaseId) }),
  })
}

export async function downloadPurchaseContract(purchaseId: string, version: number, filename: string) {
  const response = await fetchWithAuth(`${base(purchaseId)}/versions/${version}/pdf`)
  if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:purchaseContract.downloadFailed'))
  triggerBlobDownload(await response.blob(), filename)
}

/** The signed copy can be stored before the car is received; the car's payable shows the same file. */
export function useUploadSignedPurchaseContract(purchaseId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['vehicle-purchase-contract', 'upload-signed'],
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file, file.name)
      return readJson<PurchaseContractState>(
        await fetchWithAuth(`${base(purchaseId)}/signed-copy`, { method: 'POST', body: form }),
        i18n.t('vehicleStock:purchaseContract.signed.uploadFailed'),
      )
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.state(purchaseId) }),
        queryClient.invalidateQueries({ queryKey: vehiclePayableKeys.all }),
      ]),
  })
}

export async function downloadSignedPurchaseContract(purchaseId: string, filename: string) {
  const response = await fetchWithAuth(`${base(purchaseId)}/signed-copy`, { cache: 'no-store' })
  if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:purchaseContract.downloadFailed'))
  triggerBlobDownload(await response.blob(), filename)
}

export function usePurchaseContractText(enabled: boolean) {
  return useQuery({
    queryKey: keys.text(),
    queryFn: async () =>
      readJson<PurchaseContractText>(
        await fetchWithAuth('/api/vehicle-purchase-contract-text'),
        i18n.t('settings:purchaseContractText.title'),
      ),
    enabled,
  })
}
