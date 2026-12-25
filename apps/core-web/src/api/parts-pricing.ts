import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

type Schemas = components['schemas']

export type PartsPriceGroup = Schemas['PriceGroupResponseDto']
export type PartsPriceRule = Schemas['PriceRuleDto']
export type PartsPriceGroupPayload = Schemas['CreatePriceGroupDto']
export type NamedCode = Schemas['NamedCodeResponseDto']
export type PartsPriceList = Schemas['PriceListResponseDto']
export type ResolvedPartsPrice = Schemas['ResolvedPartsPriceDto']
export type PartsPricePreview = Schemas['PreviewPartsPriceResponseDto']
export type ResolvePartsPricesPayload = Schemas['ResolvePartsPricesDto']
export type PartsPriceImportResult = Schemas['PriceImportResultDto']

export const partsPricingKeys = {
  all: ['parts-pricing'] as const,
  groups: () => [...partsPricingKeys.all, 'groups'] as const,
  partGroups: () => [...partsPricingKeys.all, 'part-groups'] as const,
  priceLists: () => [...partsPricingKeys.all, 'price-lists'] as const,
}

async function send<T>(url: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown): Promise<T> {
  const response = await fetchWithAuth(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) await throwHttpError(response)
  return (await response.json()) as T
}

/** The server's price for parts of one document: the same calculation every document uses. */
export async function resolvePartsPrices(payload: ResolvePartsPricesPayload): Promise<ResolvedPartsPrice[]> {
  const body = await send<Schemas['ResolvePartsPricesResponseDto']>('/api/parts-prices/resolve', 'POST', payload)
  return body.items
}

export function usePartsPriceGroups(enabled = true) {
  return useQuery({
    queryKey: partsPricingKeys.groups(),
    enabled,
    queryFn: () => send<PartsPriceGroup[]>('/api/parts-price-groups', 'GET'),
  })
}

export function usePartGroups(enabled = true) {
  return useQuery({
    queryKey: partsPricingKeys.partGroups(),
    enabled,
    queryFn: () => send<NamedCode[]>('/api/parts-groups', 'GET'),
  })
}

export function usePartsPriceLists(enabled = true) {
  return useQuery({
    queryKey: partsPricingKeys.priceLists(),
    enabled,
    queryFn: () => send<PartsPriceList[]>('/api/parts-price-lists', 'GET'),
  })
}

function useInvalidatePartsPricing() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: partsPricingKeys.all })
  }
}

export function useSavePartsPriceGroup() {
  return useMutation({
    mutationKey: [...partsPricingKeys.all, 'group', 'save'],
    mutationFn: ({ id, data }: { id?: string; data: PartsPriceGroupPayload }) =>
      send<PartsPriceGroup>(
        id ? `/api/parts-price-groups/${id}` : '/api/parts-price-groups',
        id ? 'PATCH' : 'POST',
        data,
      ),
    onSuccess: useInvalidatePartsPricing(),
  })
}

/** Creates a part group or a price list. */
export function useCreateNamedCode(resource: 'parts-groups' | 'parts-price-lists') {
  return useMutation({
    mutationKey: [...partsPricingKeys.all, 'named-code', 'create'],
    mutationFn: (data: { code: string; name: string }) => send<NamedCode>(`/api/${resource}`, 'POST', data),
    onSuccess: useInvalidatePartsPricing(),
  })
}

export function usePreviewPartsPrice() {
  return useMutation({
    mutationKey: [...partsPricingKeys.all, 'preview'],
    mutationFn: (payload: { group_id: string; sku: string }) =>
      send<PartsPricePreview>('/api/parts-price-groups/preview', 'POST', payload),
  })
}

export function usePartsPriceImport() {
  return useMutation({
    mutationKey: [...partsPricingKeys.all, 'import'],
    mutationFn: async ({ files, apply }: { files: Record<string, File>; apply: boolean }) => {
      const form = new FormData()
      for (const [name, file] of Object.entries(files)) form.append(name, file)
      const response = await fetchWithAuth(`/api/parts-price-import?apply=${apply}`, { method: 'POST', body: form })
      if (!response.ok) await throwHttpError(response)
      return (await response.json()) as PartsPriceImportResult
    },
    onSuccess: useInvalidatePartsPricing(),
  })
}
