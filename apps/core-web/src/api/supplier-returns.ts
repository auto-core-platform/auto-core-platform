import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { inventoryKeys } from './inventory'
import { purchaseOrderKeys } from './purchase-orders'

type Schemas = components['schemas']
export type SupplierReturn = Schemas['SupplierReturnDto']
export type SupplierReturnLine = Schemas['SupplierReturnLineDto']
export type SupplierReturnChannel = Schemas['SupplierReturnChannelDto']
export type SupplierReturnRule = Schemas['SupplierReturnRuleDto']
export type NewSupplierReturn = Schemas['CreateSupplierReturnDto']

const API = '/api/supplier-returns'

export const supplierReturnKeys = {
  all: ['supplier-returns'] as const,
  list: (openOnly: boolean) => [...supplierReturnKeys.all, 'list', openOnly] as const,
  detail: (id: string) => [...supplierReturnKeys.all, 'detail', id] as const,
  channel: (id: string) => [...supplierReturnKeys.all, 'channel', id] as const,
  rules: (vendorId: string) => [...supplierReturnKeys.all, 'rules', vendorId] as const,
}

async function ensureOk(response: Response, key: 'loadFailed' | 'saveFailed') {
  if (!response.ok) throw await parseHttpError(response, i18n.t(`finance:supplierReturns.${key}`))
  return response
}

async function readJson<T>(path: string): Promise<T> {
  return (await ensureOk(await fetchWithAuth(path), 'loadFailed')).json() as Promise<T>
}

async function sendJson<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  const response = await ensureOk(
    await fetchWithAuth(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    'saveFailed',
  )
  return response.json() as Promise<T>
}

/** Returns a page at a time, open ones first. */
export function useSupplierReturns(openOnly: boolean) {
  return useInfiniteQuery({
    queryKey: supplierReturnKeys.list(openOnly),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => readJson<Schemas['SupplierReturnListDto']>(`${API}?openOnly=${openOnly}&page=${pageParam}`),
    getNextPageParam: (last) => (last.meta.hasMore ? last.meta.page + 1 : undefined),
    select: ({ pages }) => pages.flatMap((page) => page.data),
  })
}

export function useSupplierReturn(id: string) {
  return useQuery<SupplierReturn>({
    queryKey: supplierReturnKeys.detail(id),
    queryFn: () => readJson(`${API}/${id}`),
  })
}

export function useReturnChannel(id: string) {
  return useQuery<SupplierReturnChannel>({
    queryKey: supplierReturnKeys.channel(id),
    queryFn: () => readJson(`${API}/${id}/channel`),
  })
}

export function useReturnRules(vendorId: string) {
  return useQuery<SupplierReturnRule[]>({
    queryKey: supplierReturnKeys.rules(vendorId),
    queryFn: () => readJson(`${API}/rules?vendorId=${encodeURIComponent(vendorId)}`),
  })
}

/** Every write moves stock or the status, so returns, stock and orders are read again. */
function useReturnMutation<TInput, TResult>(name: string, mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...supplierReturnKeys.all, name],
    mutationFn,
    onSettled: () => {
      for (const queryKey of [supplierReturnKeys.all, inventoryKeys.all, purchaseOrderKeys.all]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}

export const useCreateSupplierReturn = () =>
  useReturnMutation('create', (body: NewSupplierReturn) => sendJson<SupplierReturn>(API, body))

export const useApproveSupplierReturn = (id: string) =>
  useReturnMutation('approve', (body: Schemas['ApproveSupplierReturnDto']) => sendJson<SupplierReturn>(`${API}/${id}/approval`, body))

export const useSendSupplierReturn = (id: string) =>
  useReturnMutation('send', (body: Schemas['SendSupplierReturnDto']) => sendJson<SupplierReturn>(`${API}/${id}/send`, body))

export const useCancelSupplierReturn = (id: string) =>
  useReturnMutation('cancel', () => sendJson<SupplierReturn>(`${API}/${id}/cancel`, {}))

export const useResolveSupplierReturn = (id: string) =>
  useReturnMutation('resolve', (body: Schemas['ResolveSupplierReturnDto']) => sendJson<SupplierReturn>(`${API}/${id}/resolve`, body))

export const useCreditSupplierReturn = (id: string) =>
  useReturnMutation('credit', (body: Schemas['CreditSupplierReturnDto']) => sendJson<SupplierReturn>(`${API}/${id}/credits`, body))

export const useCloseSupplierReturnLine = (id: string) =>
  useReturnMutation('close', ({ lineId, reason }: { lineId: string; reason: string }) =>
    sendJson<SupplierReturn>(`${API}/${id}/lines/${lineId}/close`, { reason }))

export const useSaveReturnRule = () =>
  useReturnMutation('rule', (body: Schemas['SaveSupplierReturnRuleDto']) => sendJson<SupplierReturnRule[]>(`${API}/rules`, body, 'PUT'))

export const useRemoveReturnRule = () =>
  useReturnMutation('rule-remove', async (id: string) => {
    await ensureOk(await fetchWithAuth(`${API}/rules/${id}`, { method: 'DELETE' }), 'saveFailed')
  })

/** The PDF slip or the order file of a return, as a blob for opening or saving. */
export async function fetchReturnDocument(id: string, kind: 'pdf' | 'file', language: string) {
  const response = await ensureOk(await fetchWithAuth(`${API}/${id}/${kind}?language=${language}`), 'loadFailed')
  const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1]
  return { blob: await response.blob(), filename: name }
}
