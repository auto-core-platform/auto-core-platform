import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { i18n } from '@/lib/i18n'
import { fetchJsonWithAuth, throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
// Through './workshop': importing './workshop/keys' alone here splits the keys into one more startup file.
import { workshopKeys } from './workshop'

export type RepairOrderState = components['schemas']['RepairOrderStateDto']
export type RepairOrderDraft = components['schemas']['RepairOrderDraftDto']
export type RepairOrderParty = components['schemas']['RepairOrderPartyDto']
export type RepairOrderDocument = components['schemas']['RepairOrderDocumentDto']
export type SignRepairOrderPayload = components['schemas']['SignRepairOrderDto']
export type PrintRepairOrderPayload = components['schemas']['PrintRepairOrderDto']
export type RepairOrderPriceMode = PrintRepairOrderPayload['priceMode']
export type RepairOrderTerms = components['schemas']['RepairOrderTermsVersionDto']

const TERMS_API = '/api/workshop/repair-order-terms'
const ordersApi = (orderId: string) => `/api/workshop/orders/${orderId}/repair-orders`

/** Under the order detail, so a new task or a changed order reads the repair order again. */
export const repairOrderKey = (orderId: string) => [...workshopKeys.detail(orderId), 'repair-orders'] as const
const termsKey = (legalEntityId: string) => [...workshopKeys.all, 'repair-order-terms', legalEntityId] as const

const jsonBody = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export function useRepairOrder(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: repairOrderKey(orderId),
    queryFn: () => fetchJsonWithAuth<RepairOrderState>(ordersApi(orderId), i18n.t('workshop:repairOrder.loadFailed')),
    enabled: enabled && Boolean(orderId),
    // The customer signs what the screen shows, so it is read again whenever it is opened.
    refetchOnMount: 'always',
  })
}

/** Reads the order again after a change: the signed limit and the waiver are stored on it. */
function useRefreshOrder(orderId: string) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
}

export function useSignRepairOrder(orderId: string) {
  return useMutation({
    mutationKey: ['workshop', 'repair-order', 'sign'],
    mutationFn: (payload: SignRepairOrderPayload) =>
      fetchJsonWithAuth<{ id: string }>(`${ordersApi(orderId)}/sign`, i18n.t('workshop:repairOrder.signFailed'), jsonBody(payload)),
    // Also after a refusal: when the order changed, the dialog has to show what it says now.
    onSettled: useRefreshOrder(orderId),
  })
}

export function usePrintRepairOrder(orderId: string) {
  return useMutation({
    mutationKey: ['workshop', 'repair-order', 'print'],
    mutationFn: (payload: PrintRepairOrderPayload) =>
      fetchJsonWithAuth<{ id: string }>(`${ordersApi(orderId)}/print`, i18n.t('workshop:repairOrder.printFailed'), jsonBody(payload)),
    // Also after a refusal: when the order changed, the dialog has to show what it says now.
    onSettled: useRefreshOrder(orderId),
  })
}

export function useUploadRepairOrderScan(orderId: string) {
  return useMutation({
    mutationKey: ['workshop', 'repair-order', 'scan'],
    mutationFn: ({ id, file, signedByName }: { id: string; file: File; signedByName: string }) => {
      const body = new FormData()
      body.set('file', file)
      body.set('signedByName', signedByName)
      return fetchJsonWithAuth<{ id: string }>(`${ordersApi(orderId)}/${id}/scan`, i18n.t('workshop:repairOrder.scanFailed'), {
        method: 'POST',
        body,
      })
    },
    onSuccess: useRefreshOrder(orderId),
  })
}

export function useWaiveRepairOrder(orderId: string) {
  return useMutation({
    mutationKey: ['workshop', 'repair-order', 'waiver'],
    mutationFn: (reason: string) =>
      fetchJsonWithAuth<RepairOrderState>(`${ordersApi(orderId)}/waiver`, i18n.t('workshop:repairOrder.waiver.failed'), jsonBody({ reason })),
    onSuccess: useRefreshOrder(orderId),
  })
}

export async function fetchRepairOrderFile(orderId: string, id: string, kind: 'pdf' | 'scan'): Promise<Blob> {
  const res = await fetchWithAuth(`${ordersApi(orderId)}/${id}/${kind}`)
  if (!res.ok) await throwApiResponseError(res, i18n.t('workshop:repairOrder.fileFailed'))
  return res.blob()
}

export function useRepairOrderTerms(legalEntityId: string) {
  return useQuery({
    queryKey: termsKey(legalEntityId),
    queryFn: () =>
      fetchJsonWithAuth<{ current: RepairOrderTerms | null }>(
        `${TERMS_API}?legalEntityId=${encodeURIComponent(legalEntityId)}`,
        i18n.t('settings:legalEntities.repairOrder.loadFailed'),
      ),
  })
}

export function useApproveRepairOrderTerms(legalEntityId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'repair-order', 'terms'],
    mutationFn: (payload: { bodyDe: string; bodyEn: string }) =>
      fetchJsonWithAuth<{ current: RepairOrderTerms | null }>(
        `${TERMS_API}?legalEntityId=${encodeURIComponent(legalEntityId)}`,
        i18n.t('settings:legalEntities.repairOrder.saveFailed'),
        jsonBody(payload),
      ),
    onSuccess: (result) => queryClient.setQueryData(termsKey(legalEntityId), result),
  })
}
