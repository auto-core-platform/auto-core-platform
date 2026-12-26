import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { counterPartKeys } from './counter-part-keys'
import { purchaseOrderKeys } from './purchase-orders'
import type { components } from './generated/openapi'

export type PartCancellation = components['schemas']['PartCancellationDto']
export type OnOrderPart = components['schemas']['OnOrderPartDto']
export type PartCancellationWish = components['schemas']['PartCancellationWishDto']['wish']
export type PartCancellationRequest = components['schemas']['RequestPartCancellationDto']
export type PartCancellationAnswer = components['schemas']['AnswerPartCancellationDto']
export type PartCancellationDecision = components['schemas']['DecidePartCancellationDto']
export type OnOrderFilter = { workshopOrderId?: string; workshopLineItemIds?: string; salesOrderId?: string }

const API = '/api/part-cancellations'

/** Under the purchase order keys: a receipt or a change of an order refreshes the cancellations with it. */
export const partCancellationKeys = {
  all: [...purchaseOrderKeys.all, 'part-cancellations'] as const,
  list: (purchaseOrderId?: string) => [...partCancellationKeys.all, 'list', purchaseOrderId ?? ''] as const,
  onOrder: (filter: OnOrderFilter) => [...partCancellationKeys.all, 'on-order', filter] as const,
  draft: (itemId: string, language: string) => [...partCancellationKeys.all, 'draft', itemId, language] as const,
}

async function ensureOk(response: Response, fallbackKey: 'loadFailed' | 'saveFailed') {
  if (!response.ok) throw await parseHttpError(response, i18n.t(`finance:partCancellation.${fallbackKey}`))
  return response
}

async function readJson<T>(path: string): Promise<T> {
  return (await ensureOk(await fetchWithAuth(path), 'loadFailed')).json() as Promise<T>
}

async function postJson(path: string, body: unknown): Promise<void> {
  await ensureOk(
    await fetchWithAuth(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    'saveFailed',
  )
}

export function usePartCancellations(purchaseOrderId?: string, enabled = true) {
  return useQuery<PartCancellation[]>({
    queryKey: partCancellationKeys.list(purchaseOrderId),
    enabled,
    refetchOnMount: 'always',
    queryFn: () => readJson(purchaseOrderId ? `${API}?purchaseOrderId=${purchaseOrderId}` : API),
  })
}

export function useOnOrderParts(filter: OnOrderFilter, enabled: boolean) {
  return useQuery<OnOrderPart[]>({
    queryKey: partCancellationKeys.onOrder(filter),
    enabled,
    refetchOnMount: 'always',
    queryFn: () => {
      const params = new URLSearchParams(filter as Record<string, string>)
      return readJson(`${API}/on-order?${params.toString()}`)
    },
  })
}

export function useCancellationDraft(itemId: string, language: 'de' | 'en') {
  return useQuery<components['schemas']['PartCancellationRequestDraftDto']>({
    queryKey: partCancellationKeys.draft(itemId, language),
    queryFn: () => readJson(`${API}/${itemId}/request-draft?language=${language}`),
  })
}

function useRefreshAfterCancellationWrite() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
    void queryClient.invalidateQueries({ queryKey: counterPartKeys.all })
  }
}

export function useSendCancellationWish() {
  const refresh = useRefreshAfterCancellationWrite()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'wish'],
    mutationFn: (input: components['schemas']['PartCancellationWishDto']) => postJson(`${API}/wish`, input),
    onSettled: refresh,
  })
}

export function useRequestCancellation() {
  const refresh = useRefreshAfterCancellationWrite()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'request'],
    mutationFn: ({ id, ...body }: PartCancellationRequest & { id: string }) => postJson(`${API}/${id}/request`, body),
    onSettled: refresh,
  })
}

export function useAnswerCancellation() {
  const refresh = useRefreshAfterCancellationWrite()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'answer'],
    mutationFn: ({ id, ...body }: PartCancellationAnswer & { id: string }) => postJson(`${API}/${id}/answer`, body),
    onSettled: refresh,
  })
}

export function useDecidePartCancellation() {
  const refresh = useRefreshAfterCancellationWrite()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'decide'],
    mutationFn: ({ id, ...body }: PartCancellationDecision & { id: string }) => postJson(`${API}/${id}/decide`, body),
    onSettled: refresh,
  })
}
