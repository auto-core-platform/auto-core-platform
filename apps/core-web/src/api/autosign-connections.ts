import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth } from './api-error'

export type AutosignConnection = components['schemas']['AutosignConnectionResponseDto']
export type AutosignFailedRequest = components['schemas']['AutosignFailedRequestDto']
export type AutosignRetryResult = components['schemas']['AutosignRetryResponseDto']
export type AutosignClient = components['schemas']['AutosignClientDto']
export type AutosignTestResult = components['schemas']['AutosignConnectionTestResponseDto']
export type CreateAutosignConnectionPayload = components['schemas']['CreateAutosignConnectionDto']
export type UpdateAutosignConnectionPayload = components['schemas']['UpdateAutosignConnectionDto']
export type AutosignKind = NonNullable<CreateAutosignConnectionPayload['enabledKinds']>[number]

export const AUTOSIGN_KINDS = ['WORKSHOP_ESTIMATE', 'CUSTOMER_PRIVACY_DECLARATION'] as const satisfies readonly AutosignKind[]

const BASE = '/api/settings/integrations/autosign/connections'

export const autosignKeys = {
  all: ['autosign-connections'] as const,
  list: () => [...autosignKeys.all, 'list'] as const,
  mutate: () => [...autosignKeys.all, 'mutate'] as const,
  clients: (id: string) => [...autosignKeys.all, 'clients', id] as const,
  failed: (id: string) => [...autosignKeys.all, 'failed', id] as const,
}

function jsonInit(method: string, body?: unknown, headers: Record<string, string> = {}): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }
}

export function useAutosignConnections() {
  return useQuery<{ data: AutosignConnection[] }>({
    queryKey: autosignKeys.list(),
    queryFn: () => fetchJsonWithAuth(BASE, 'Failed to load autosign connections'),
  })
}

type AutosignAction =
  | { kind: 'create'; payload: CreateAutosignConnectionPayload; idempotencyKey: string }
  | { kind: 'update'; id: string; payload: UpdateAutosignConnectionPayload }
  | { kind: 'test'; id: string }
  | { kind: 'retry'; id: string; requestId: string; idempotencyKey: string }

function buildRequest(action: AutosignAction): { path: string; init: RequestInit } {
  switch (action.kind) {
    case 'create':
      return { path: BASE, init: jsonInit('POST', action.payload, { 'Idempotency-Key': action.idempotencyKey }) }
    case 'update':
      return { path: `${BASE}/${action.id}`, init: jsonInit('PATCH', action.payload) }
    case 'test':
      return { path: `${BASE}/${action.id}/test`, init: jsonInit('POST') }
    case 'retry':
      return { path: `${BASE}/${action.id}/failed-requests/${action.requestId}/retry`, init: { method: 'POST', headers: { 'Idempotency-Key': action.idempotencyKey } } }
  }
}

/** One mutation against the autosign settings API; the list refetches afterwards. The API key is only ever sent, never read back. */
export function useAutosignMutation<TResult>(fallback: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: autosignKeys.mutate(),
    mutationFn: (action: AutosignAction) => {
      const { path, init } = buildRequest(action)
      return fetchJsonWithAuth<TResult>(path, fallback, init)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: autosignKeys.all })
    },
  })
}

export function useAutosignClients(id: string, enabled: boolean) {
  return useQuery<{ data: AutosignClient[] }>({
    queryKey: autosignKeys.clients(id),
    enabled,
    retry: false,
    queryFn: () => fetchJsonWithAuth(`${BASE}/${id}/clients`, 'Failed to load autosign tablets'),
  })
}

/** The dead-letter list of one connection: failed requests nobody retried yet (ADR-0049 §5.5). */
export function useAutosignFailedRequests(id: string) {
  return useQuery<{ data: AutosignFailedRequest[] }>({
    queryKey: autosignKeys.failed(id),
    queryFn: () => fetchJsonWithAuth(`${BASE}/${id}/failed-requests`, 'Failed to load failed autosign requests'),
  })
}
