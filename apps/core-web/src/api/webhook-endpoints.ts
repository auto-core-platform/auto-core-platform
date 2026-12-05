import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'

export type WebhookEndpoint = components['schemas']['WebhookEndpointResponseDto']
export type WebhookEndpointWithSecret = components['schemas']['WebhookEndpointWithSecretResponseDto']
export type WebhookEndpointList = components['schemas']['WebhookEndpointListResponseDto']
export type CreateWebhookEndpointPayload = components['schemas']['CreateWebhookEndpointDto']
export type WebhookTestPingResult = components['schemas']['WebhookTestPingResponseDto']

export const webhookEndpointKeys = {
  all: ['webhook-endpoints'] as const,
  list: () => [...webhookEndpointKeys.all, 'list'] as const,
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
        await throwHttpError(response, 'Failed to load webhook endpoints')
      }
      return response.json()
    },
  })
}

function useInvalidatingMutation<TVariables, TResult>(mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: webhookEndpointKeys.all })
    },
  })
}

export function useCreateWebhookEndpoint() {
  return useInvalidatingMutation((payload: CreateWebhookEndpointPayload) =>
    postJson<WebhookEndpointWithSecret>('/api/webhook-endpoints', 'Failed to create webhook endpoint', payload),
  )
}

export function useRotateWebhookEndpoint() {
  return useInvalidatingMutation((id: string) =>
    postJson<WebhookEndpointWithSecret>(`/api/webhook-endpoints/${id}/rotate`, 'Failed to rotate webhook secret'),
  )
}

export function useRevokeWebhookEndpoint() {
  return useInvalidatingMutation((id: string) =>
    postJson<WebhookEndpoint>(`/api/webhook-endpoints/${id}/revoke`, 'Failed to revoke webhook endpoint'),
  )
}

export function useTestPingWebhookEndpoint() {
  return useMutation({
    mutationFn: (id: string) =>
      postJson<WebhookTestPingResult>(`/api/webhook-endpoints/${id}/test-ping`, 'Failed to send test ping'),
  })
}
