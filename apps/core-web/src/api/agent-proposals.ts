import { i18n } from '@/lib/i18n'
import {
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import type { components } from './generated/openapi'
import { agentActionKeys } from './agent-actions'
import { agentSupervisionTriageKeys } from './agent-supervision-triage'
import { estimateQueryRoots } from './estimate-query-keys'
import { workshopKeys } from './workshop/keys'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'

export type AgentProposal = components['schemas']['AgentProposalResponseDto']
export type AgentProposalListResponse = components['schemas']['AgentProposalListResponseDto']
export type BatchApplyAgentProposalResult = components['schemas']['BatchApplyAgentProposalResultDto']

export const MAX_AGENT_PROPOSAL_IDS_PER_REQUEST = 100

export interface AgentProposalFilters {
  status?: string
  limit?: number
  ids?: string[]
  q?: string
  created_from?: string
  created_to?: string
  cursor?: string
}

export interface RejectAgentProposalParams {
  id: string
  reason?: string
}

export const agentProposalKeys = {
  all: ['agent-proposals'] as const,
  lists: () => [...agentProposalKeys.all, 'list'] as const,
  list: (filters: AgentProposalFilters = {}) =>
    [...agentProposalKeys.lists(), filters] as const,
  details: () => [...agentProposalKeys.all, 'detail'] as const,
  detail: (id: string) => [...agentProposalKeys.details(), id] as const,
}


function invalidateProposalQueries(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: agentProposalKeys.all })
  queryClient.invalidateQueries({ queryKey: agentActionKeys.all })
  queryClient.invalidateQueries({ queryKey: agentSupervisionTriageKeys.all })
  // An approved line changes the order's estimate state (overrun, AUT-2802). A cached estimate from before is dropped,
  // not only marked stale: the order page would check a follow-up link (?action=) against it and ignore the link.
  queryClient.removeQueries({ queryKey: estimateQueryRoots.estimates, type: 'inactive' })
  queryClient.invalidateQueries({ queryKey: estimateQueryRoots.estimates })
  // A decided finding must leave the order's open findings at once (AUT-4464).
  queryClient.invalidateQueries({
    queryKey: workshopKeys.details(),
    predicate: (query) => query.queryKey.at(-1) === 'mechanic-findings',
  })
}

export function chunkAgentProposalIds(
  ids: string[],
  chunkSize = MAX_AGENT_PROPOSAL_IDS_PER_REQUEST,
): string[][] {
  if (chunkSize <= 0) {
    return []
  }
  const chunks: string[][] = []
  for (let index = 0; index < ids.length; index += chunkSize) {
    chunks.push(ids.slice(index, index + chunkSize))
  }
  return chunks
}

export async function fetchAgentProposalsList(
  filters: AgentProposalFilters = {},
): Promise<AgentProposalListResponse> {
  const params = new URLSearchParams()
  if (filters.status) params.append('status', filters.status)
  if (filters.limit !== undefined) params.append('limit', String(filters.limit))
  if (filters.q) params.append('q', filters.q)
  if (filters.created_from) params.append('created_from', filters.created_from)
  if (filters.created_to) params.append('created_to', filters.created_to)
  if (filters.cursor) params.append('cursor', filters.cursor)
  if (filters.ids?.length) {
    for (const id of filters.ids) {
      params.append('ids', id)
    }
  }

  const query = params.toString()
  const url = query ? `/api/agent-proposals?${query}` : '/api/agent-proposals'
  const response = await fetchWithAuth(url)

  if (!response.ok) {
    await throwHttpError(response, i18n.t('common:apiErrors.agent.approvals.loadFailed'))
  }

  return response.json()
}

/** Newest-first proposal history; `fetchNextPage` appends older pages. */
export function useAgentProposals(
  filters: AgentProposalFilters = {},
  enabled = true,
) {
  const query = useInfiniteQuery({
    queryKey: agentProposalKeys.list(filters),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchAgentProposalsList(pageParam ? { ...filters, cursor: pageParam } : filters),
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  })

  const pages = query.data?.pages
  const data = useMemo(
    () =>
      pages && {
        data: pages.flatMap((page) => page.data),
        total: pages[0]?.total ?? null,
      },
    [pages],
  )

  // A failed older page keeps the loaded history; the list offers its own retry.
  const isError = query.isError && !query.isFetchNextPageError
  return { ...query, data, isError }
}

export function useAgentProposalsByIds(
  ids: string[],
  options: { status?: string; enabled?: boolean } = {},
) {
  const { status = 'PENDING', enabled = true } = options
  const chunks = useMemo(() => chunkAgentProposalIds(ids), [ids])

  const results = useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: agentProposalKeys.list({
        status,
        limit: chunk.length,
        ids: chunk,
      }),
      enabled: enabled && chunk.length > 0,
      queryFn: () =>
        fetchAgentProposalsList({
          status,
          limit: chunk.length,
          ids: chunk,
        }),
    })),
  })

  const data = useMemo((): Pick<AgentProposalListResponse, 'data'> => {
    const merged = results.flatMap((result) => result.data?.data ?? [])
    return { data: merged }
  }, [results])

  const isLoading = results.some((result) => result.isLoading)
  const isError = results.some((result) => result.isError)

  const refetch = () => {
    for (const result of results) {
      void result.refetch()
    }
  }

  return { data, isLoading, isError, refetch }
}

export function useApproveAgentProposal() {
  const queryClient = useQueryClient()

  return useMutation<AgentProposal, Error, string>({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/agent-proposals/${id}/approve`, {
        method: 'POST',
      })

      if (!response.ok) {
        await throwHttpError(response, i18n.t('agent:approvals.approveError'))
      }

      return response.json()
    },
    onSettled: () => {
      invalidateProposalQueries(queryClient)
    },
  })
}

/** Puts an expired proposal in the queue again; the server checks the target as it is now. */
export function useResubmitAgentProposal() {
  const queryClient = useQueryClient()

  return useMutation<AgentProposal, Error, string>({
    mutationKey: ['agent-proposals', 'resubmit'],
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/agent-proposals/${id}/resubmit`, {
        method: 'POST',
      })

      if (!response.ok) {
        await throwHttpError(response, i18n.t('agent:approvals.resubmitError'))
      }

      return response.json()
    },
    onSettled: () => {
      invalidateProposalQueries(queryClient)
    },
  })
}

async function postBatchApply(ids: string[]): Promise<BatchApplyAgentProposalResult[]> {
  const response = await fetchWithAuth('/api/agent-proposals/batch-apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })

  if (!response.ok) {
    await throwHttpError(response, i18n.t('agent:approvals.batch.requestError'))
  }

  const body: components['schemas']['BatchApplyAgentProposalsResponseDto'] = await response.json()
  return body.results
}

/** Approves several proposals with one request per 100 ids; every id gets its own outcome (a failure does not stop the others). */
export function useBatchApplyAgentProposals() {
  const queryClient = useQueryClient()

  return useMutation<BatchApplyAgentProposalResult[], Error, string[]>({
    mutationKey: ['agent-proposals', 'batch-apply'],
    mutationFn: async (ids: string[]) => {
      const results: BatchApplyAgentProposalResult[] = []
      for (const chunk of chunkAgentProposalIds(ids)) {
        try {
          results.push(...(await postBatchApply(chunk)))
        } catch (error) {
          // Keep what earlier chunks already applied; only the failed chunk is reported as failed.
          if (results.length === 0) throw error
          results.push(...chunk.map((id) => ({ id, status: 'failed' as const })))
        }
      }
      return results
    },
    onSettled: () => {
      invalidateProposalQueries(queryClient)
    },
  })
}

/** Closes a manual-only proposal as done by the current member. */
export function useCompleteAgentProposal() {
  const queryClient = useQueryClient()

  return useMutation<AgentProposal, Error, string>({
    mutationKey: ['agentProposal', 'completeManually'],
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/agent-proposals/${id}/complete-manually`, {
        method: 'POST',
      })

      if (!response.ok) {
        await throwHttpError(response, i18n.t('agent:approvals.completeError'))
      }

      return response.json()
    },
    onSettled: () => {
      invalidateProposalQueries(queryClient)
    },
  })
}

export function useRejectAgentProposal() {
  const queryClient = useQueryClient()

  return useMutation<AgentProposal, Error, RejectAgentProposalParams>({
    mutationFn: async ({ id, reason }: RejectAgentProposalParams) => {
      const response = await fetchWithAuth(`/api/agent-proposals/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reason !== undefined ? { reason } : {}),
      })

      if (!response.ok) {
        await throwHttpError(response, i18n.t('agent:approvals.rejectError'))
      }

      return response.json()
    },
    onSettled: () => {
      invalidateProposalQueries(queryClient)
    },
  })
}
