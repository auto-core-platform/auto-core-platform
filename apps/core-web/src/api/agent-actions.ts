import { i18n } from '@/lib/i18n'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { getErrorMessageFromResponse as getErrorMessage } from '@/lib/error-utils'

export type AgentActionLog = components['schemas']['AgentActionLogResponseDto']
export type AgentActionLogListResponse =
  components['schemas']['AgentActionLogListResponseDto']
export type AgentActionTraceDetailResponse =
  components['schemas']['AgentActionTraceDetailResponseDto']

export type AgentActionStatus = AgentActionLog['status']
export type AgentActionTier = AgentActionLog['tier']

export type AgentActionFilters = {
  traceId?: string
  actionType?: string
  actionTypes?: string
  excludeActionTypes?: string
  agentId?: string
  status?: AgentActionStatus
  tier?: AgentActionTier
  entityType?: string
  entityId?: string
  fromDate?: string
  toDate?: string
  startDate?: string
  endDate?: string
  limit?: number
  cursor?: string
  [key: string]: unknown
}

export const agentActionKeys = {
  all: ['agent-actions'] as const,
  lists: () => [...agentActionKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown> = {}) =>
    [...agentActionKeys.lists(), filters] as const,
  details: () => [...agentActionKeys.all, 'detail'] as const,
  detail: (traceId: string) => [...agentActionKeys.details(), traceId] as const,
}


function buildAgentActionParams(filters: AgentActionFilters, cursor: string | undefined): URLSearchParams {
  const entries = {
    traceId: filters.traceId,
    actionType: filters.actionType,
    actionTypes: filters.actionTypes,
    excludeActionTypes: filters.excludeActionTypes,
    agentId: filters.agentId,
    status: filters.status,
    tier: filters.tier,
    entityType: filters.entityType,
    entityId: filters.entityId,
    startDate: filters.startDate ?? filters.fromDate,
    endDate: filters.endDate ?? filters.toDate,
    limit: filters.limit === undefined ? undefined : String(filters.limit),
    cursor,
  }
  return new URLSearchParams(
    Object.entries(entries).flatMap(([key, value]) => (value ? [[key, value]] : [])),
  )
}

export function useAgentActions(filters: AgentActionFilters = {}) {
  return useInfiniteQuery({
    queryKey: agentActionKeys.list(filters),
    initialPageParam: filters.cursor,
    queryFn: async ({ pageParam }) => {
      const params = buildAgentActionParams(filters, pageParam)

      const query = params.toString()
      const url = query ? `/api/agent-actions?${query}` : '/api/agent-actions'
      const response = await fetchWithAuth(url)

      if (!response.ok) {
        throw new Error(
          await getErrorMessage(response, i18n.t('common:apiErrors.agent.activity.loadFailed')),
        )
      }

      return response.json()
    },
    getNextPageParam: (lastPage: AgentActionLogListResponse) =>
      lastPage.nextCursor ?? undefined,
  })
}

export function useAgentActionTraceDetail(traceId: string) {
  return useQuery<AgentActionTraceDetailResponse>({
    queryKey: agentActionKeys.detail(traceId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/agent-actions/${traceId}`)

      if (!response.ok) {
        throw new Error(
          await getErrorMessage(
            response,
            i18n.t('common:apiErrors.agent.traceDialog.loadFailed'),
          ),
        )
      }

      return response.json()
    },
    enabled: Boolean(traceId),
  })
}
