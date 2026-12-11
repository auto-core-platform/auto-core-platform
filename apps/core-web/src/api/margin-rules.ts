import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'

import type {
  CreateMarginRulePayload,
  MarginRulePreview,
  PreviewMarginRulePayload,
  MarginRule,
  PriceJumpThreshold,
  UpdateMarginRulePayload,
  UpdatePriceJumpThresholdPayload,
} from './types'
import { fetchWithAuth } from './client'

export const marginRuleKeys = {
  all: ['margin-rules'] as const,
  list: () => [...marginRuleKeys.all, 'list'] as const,
  threshold: () => [...marginRuleKeys.all, 'threshold'] as const,
  vendorArticles: (vendorId: string) =>
    [...marginRuleKeys.all, 'vendor-articles', vendorId] as const,
}

export function useMarginRules() {
  return useQuery({
    queryKey: marginRuleKeys.list(),
    queryFn: async () => {
      const response = await fetchWithAuth('/api/margin-rules')
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<MarginRule[]>
    },
  })
}

export function usePriceJumpThreshold() {
  return useQuery({
    queryKey: marginRuleKeys.threshold(),
    queryFn: async () => {
      const response = await fetchWithAuth('/api/margin-rules/threshold')
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<PriceJumpThreshold>
    },
  })
}

export function useCreateMarginRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateMarginRulePayload) => {
      const response = await fetchWithAuth('/api/margin-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<MarginRule>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: marginRuleKeys.all })
    },
  })
}

export function useUpdateMarginRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string
      data: UpdateMarginRulePayload
    }) => {
      const response = await fetchWithAuth(`/api/margin-rules/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<MarginRule>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: marginRuleKeys.all })
    },
  })
}

export function useDeleteMarginRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/margin-rules/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<{ success: boolean }>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: marginRuleKeys.all })
    },
  })
}

export function useUpdatePriceJumpThreshold() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: UpdatePriceJumpThresholdPayload) => {
      const response = await fetchWithAuth('/api/margin-rules/threshold', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<PriceJumpThreshold>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: marginRuleKeys.threshold() })
    },
  })
}

export { useVendorArticles } from './vendors'

export function usePreviewMarginRule() {
  return useMutation({
    mutationKey: ['margin-rules', 'preview'],
    mutationFn: async (payload: PreviewMarginRulePayload) => {
      const response = await fetchWithAuth('/api/margin-rules/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<MarginRulePreview>
    },
  })
}
