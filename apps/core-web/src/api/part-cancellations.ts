import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { counterPartKeys } from './counter-part-keys'
import { partsShortageKeys } from './parts-requisitions'
import { purchaseOrderKeys } from './purchase-orders'
import type { components } from './generated/openapi'

export type PartCancellationEntry = components['schemas']['PartCancellationEntryDto']
export type OnOrderPart = components['schemas']['OnOrderPartDto']
export type PartCancellationPreview = components['schemas']['PartCancellationPreviewResponseDto']
export type PartCancelDecision = components['schemas']['PartCancellationDecisionDto']['decision']
export type PartCancelMethod = components['schemas']['PartCancellationRequestDto']['method']
export type PartCancelWish = components['schemas']['PartCancellationWishDto']['wish']

export const partCancellationKeys = {
  all: ['part-cancellations'] as const,
  list: (purchaseOrderId?: string) => ['part-cancellations', 'list', purchaseOrderId ?? null] as const,
  onOrder: (query: string) => ['part-cancellations', 'on-order', query] as const,
  preview: (ids: readonly string[], language: string) => ['part-cancellations', 'preview', ids, language] as const,
}

const language = () => (i18n.language?.startsWith('en') ? 'en' : 'de')

async function ensureOk(response: Response, fallbackKey: 'finance:partCancel.loadFailed' | 'finance:partCancel.saveFailed') {
  if (!response.ok) throw await parseHttpError(response, i18n.t(fallbackKey))
  return response
}

const read = async (response: Promise<Response>) => (await ensureOk(await response, 'finance:partCancel.loadFailed')).json()
const write = async (response: Promise<Response>) => {
  await ensureOk(await response, 'finance:partCancel.saveFailed')
}

const json = (body: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export function usePartCancellations(purchaseOrderId?: string, enabled = true) {
  return useQuery<PartCancellationEntry[]>({
    queryKey: partCancellationKeys.list(purchaseOrderId),
    enabled,
    // Cancelled jobs and receipts happen on other screens.
    refetchOnMount: 'always',
    queryFn: () =>
      read(
        fetchWithAuth(
          purchaseOrderId
            ? `/api/part-cancellations?purchaseOrderId=${encodeURIComponent(purchaseOrderId)}`
            : '/api/part-cancellations',
        ),
      ),
  })
}

export type OnOrderScope = { workshopOrderId?: string; salesOrderId?: string }

export function useOnOrderParts({ workshopOrderId, salesOrderId }: OnOrderScope) {
  const query = workshopOrderId
    ? `workshopOrderId=${encodeURIComponent(workshopOrderId)}`
    : salesOrderId
      ? `salesOrderId=${encodeURIComponent(salesOrderId)}`
      : ''
  return useQuery<OnOrderPart[]>({
    queryKey: partCancellationKeys.onOrder(query),
    enabled: query !== '',
    refetchOnMount: 'always',
    queryFn: () => read(fetchWithAuth(`/api/part-cancellations/on-order?${query}`)),
  })
}

export function useCancellationPreview(purchaseOrderItemIds: string[]) {
  const lang = language()
  return useQuery<PartCancellationPreview>({
    queryKey: partCancellationKeys.preview(purchaseOrderItemIds, lang),
    queryFn: () => read(fetchWithAuth('/api/part-cancellations/preview', { method: 'POST', ...json({ purchaseOrderItemIds, language: lang }) })),
  })
}

/** Every write can change the order, what is on order and the shortages of other jobs. */
function useRefresh() {
  const queryClient = useQueryClient()
  return () => {
    for (const queryKey of [partCancellationKeys.all, purchaseOrderKeys.all, partsShortageKeys.all, counterPartKeys.all]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
}

export function useRecordCancelWish() {
  const refresh = useRefresh()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'wish'],
    mutationFn: async (input: { purchaseOrderItemIds: string[]; wish: PartCancelWish }) => {
      await write(fetchWithAuth('/api/part-cancellations/wishes', { method: 'PUT', ...json(input) }))
    },
    onSettled: refresh,
  })
}

export function useDecidePartCancellation() {
  const refresh = useRefresh()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'decision'],
    mutationFn: async ({ id, ...body }: { id: string; decision: PartCancelDecision; workshopTaskLineItemId?: string }) => {
      await write(fetchWithAuth(`/api/part-cancellations/${id}/decision`, { method: 'POST', ...json(body) }))
    },
    onSettled: refresh,
  })
}

export function useRequestPartCancellation() {
  const refresh = useRefresh()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'request'],
    mutationFn: async (input: Omit<components['schemas']['PartCancellationRequestDto'], 'language'>) => {
      await write(fetchWithAuth('/api/part-cancellations/requests', { method: 'POST', ...json({ ...input, language: language() }) }))
    },
    onSettled: refresh,
  })
}

export function useAnswerPartCancellation() {
  const refresh = useRefresh()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'answer'],
    mutationFn: async ({ id, ...body }: { id: string } & components['schemas']['PartCancellationAnswerDto']) => {
      await write(fetchWithAuth(`/api/part-cancellations/${id}/answer`, { method: 'POST', ...json(body) }))
    },
    onSettled: refresh,
  })
}

export function useClosePartCancellation() {
  const refresh = useRefresh()
  return useMutation({
    mutationKey: [...partCancellationKeys.all, 'close'],
    mutationFn: async (id: string) => {
      await write(fetchWithAuth(`/api/part-cancellations/${id}/close`, { method: 'POST' }))
    },
    onSettled: refresh,
  })
}
