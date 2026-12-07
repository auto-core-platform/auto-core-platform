import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type WebhookEndpoint = components['schemas']['WebhookEndpointResponseDto']
export type WebhookEndpointWithSecret = components['schemas']['WebhookEndpointWithSecretResponseDto']
export type WebhookEndpointList = components['schemas']['WebhookEndpointListResponseDto']
export type CreateWebhookEndpointPayload = components['schemas']['CreateWebhookEndpointDto']
export type WebhookTestPingResult = components['schemas']['WebhookTestPingResponseDto']

export type WebhookEventTypeList = components['schemas']['WebhookEventTypeListResponseDto']

export const webhookEndpointKeys = {
  all: ['webhook-endpoints'] as const,
  list: () => [...webhookEndpointKeys.all, 'list'] as const,
  eventTypes: () => [...webhookEndpointKeys.all, 'event-types'] as const,
}

async function postJson<T>(path: string, failure: string, body?: unknown): Promise<T> {
  const response = await fetchWithAuth(path, {
    method: 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    await throwHttpError(response, failure)
  }
  return response.json() as Promise<T>
}

export function useWebhookEndpoints(enabled = true) {
  return useQuery<WebhookEndpointList>({
    queryKey: webhookEndpointKeys.list(),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/webhook-endpoints')
      if (!response.ok) {
        await throwHttpError(response, i18n.t('settings:webhooks.loadFailed'))
      }
      return response.json()
    },
  })
}

export function useWebhookEventTypes(enabled = true) {
  return useQuery<WebhookEventTypeList>({
    queryKey: webhookEndpointKeys.eventTypes(),
    enabled,
    staleTime: Infinity,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/webhook-event-types')
      if (!response.ok) {
        await throwHttpError(response, i18n.t('settings:webhooks.eventTypesLoadFailed'))
      }
      return response.json()
    },
  })
}

export function useCreateWebhookEndpoint() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...webhookEndpointKeys.all, 'create'],
    mutationFn: (payload: CreateWebhookEndpointPayload) =>
      postJson<WebhookEndpointWithSecret>('/api/webhook-endpoints', i18n.t('settings:webhooks.toast.createFailed'), payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: webhookEndpointKeys.all })
    },
  })
}

export function useRotateWebhookEndpoint() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...webhookEndpointKeys.all, 'rotate'],
    mutationFn: (id: string) =>
      postJson<WebhookEndpointWithSecret>(`/api/webhook-endpoints/${id}/rotate`, i18n.t('settings:webhooks.toast.rotateFailed')),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: webhookEndpointKeys.all })
    },
  })
}

export function useRevokeWebhookEndpoint() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...webhookEndpointKeys.all, 'revoke'],
    mutationFn: (id: string) =>
      postJson<WebhookEndpoint>(`/api/webhook-endpoints/${id}/revoke`, i18n.t('settings:webhooks.toast.revokeFailed')),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: webhookEndpointKeys.all })
    },
  })
}

export function useEnableWebhookEndpoint() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...webhookEndpointKeys.all, 'enable'],
    mutationFn: (id: string) =>
      postJson<WebhookEndpoint>(`/api/webhook-endpoints/${id}/enable`, i18n.t('settings:webhooks.toast.enableFailed')),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: webhookEndpointKeys.all })
    },
  })
}

export function useTestPingWebhookEndpoint() {
  return useMutation({
    mutationKey: [...webhookEndpointKeys.all, 'test-ping'],
    mutationFn: (id: string) =>
      postJson<WebhookTestPingResult>(`/api/webhook-endpoints/${id}/test-ping`, i18n.t('settings:webhooks.toast.pingFailed')),
  })
}
