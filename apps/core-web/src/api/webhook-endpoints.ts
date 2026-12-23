import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type WebhookEndpoint = components['schemas']['WebhookEndpointResponseDto']
export type WebhookEndpointListItem = components['schemas']['WebhookEndpointListItemDto']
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
    mutationFn: ({ id, invalidatePreviousSecret }: { id: string; invalidatePreviousSecret: boolean }) =>
      postJson<WebhookEndpointWithSecret>(`/api/webhook-endpoints/${id}/rotate`, i18n.t('settings:webhooks.toast.rotateFailed'), {
        invalidatePreviousSecret,
      }),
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

export type WebhookDelivery = components['schemas']['WebhookDeliveryResponseDto']
export type WebhookDeliveryList = components['schemas']['WebhookDeliveryListResponseDto']
export type WebhookDeliveryStatus = WebhookDelivery['status']
export type WebhookReplayResult = Pick<components['schemas']['WebhookReplayResponseDto'], 'created' | 'requeued'>

/** The API caps a delivery page at 100 rows. */
const WEBHOOK_DELIVERY_PAGE_SIZE = 100
const REPLAY_MAX_ROUNDS = 10
const DEAD_SCAN_MAX_PAGES = 20

export const webhookDeliveryKeys = {
  endpoint: (id: string) => [...webhookEndpointKeys.all, 'deliveries', id] as const,
  list: (id: string, status: WebhookDeliveryStatus | null, limit: number) =>
    [...webhookDeliveryKeys.endpoint(id), status ?? 'all', limit] as const,
}

async function fetchDeliveries(
  id: string,
  status: WebhookDeliveryStatus | null,
  limit: number,
  beforeSequence?: string | null,
): Promise<WebhookDeliveryList> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (status) params.set('status', status)
  if (beforeSequence) params.set('beforeSequence', beforeSequence)
  const response = await fetchWithAuth(`/api/webhook-endpoints/${id}/deliveries?${params.toString()}`)
  if (!response.ok) {
    await throwHttpError(response, i18n.t('settings:webhooks.deliveries.loadFailed'))
  }
  return response.json()
}

export function useWebhookDeliveries(id: string, status: WebhookDeliveryStatus | null, limit: number, enabled = true) {
  return useQuery<WebhookDeliveryList>({
    queryKey: webhookDeliveryKeys.list(id, status, limit),
    enabled,
    queryFn: () => fetchDeliveries(id, status, limit),
  })
}

async function oldestDeadSequence(id: string): Promise<string | null> {
  let oldest: string | null = null
  let cursor: string | null = null
  for (let page = 0; page < DEAD_SCAN_MAX_PAGES; page += 1) {
    const result: WebhookDeliveryList = await fetchDeliveries(id, 'DEAD', WEBHOOK_DELIVERY_PAGE_SIZE, cursor)
    if (result.data.length > 0) oldest = result.data[result.data.length - 1].sequence
    if (!result.nextCursor) break
    cursor = result.nextCursor
  }
  return oldest
}

/** Replays from `fromSequence` (one delivery) or, when it is null, from the oldest failed delivery. */
export function useReplayWebhookDeliveries() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...webhookEndpointKeys.all, 'replay'],
    mutationFn: async ({ id, fromSequence }: { id: string; fromSequence: string | null }): Promise<WebhookReplayResult> => {
      let next: string | null = fromSequence ?? (await oldestDeadSequence(id))
      const total: WebhookReplayResult = { created: 0, requeued: 0 }
      for (let round = 0; next && round < REPLAY_MAX_ROUNDS; round += 1) {
        const result: components['schemas']['WebhookReplayResponseDto'] = await postJson(
          `/api/webhook-endpoints/${id}/replay`,
          i18n.t('settings:webhooks.deliveries.replayFailed'),
          { fromSequence: next },
        )
        total.created += result.created
        total.requeued += result.requeued
        next = result.nextFromSequence
      }
      return total
    },
    onSuccess: (_result, { id }) => {
      void queryClient.invalidateQueries({ queryKey: webhookDeliveryKeys.endpoint(id) })
      void queryClient.invalidateQueries({ queryKey: webhookEndpointKeys.list() })
    },
  })
}
