import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import {
  agentProposalKeys,
  chunkAgentProposalIds,
  useAgentProposals,
  useAgentProposalsByIds,
  useApproveAgentProposal,
  useRejectAgentProposal,
  type AgentProposal,
  type AgentProposalListResponse,
} from './agent-proposals'
import { agentActionKeys } from './agent-actions'
import { agentSupervisionTriageKeys } from './agent-supervision-triage'
import { estimateQueryRoots } from './estimate-query-keys'
import { fetchWithAuth } from './client'

vi.mock('./client', () => ({
  fetchWithAuth: vi.fn(),
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
}

function createWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
}

function createJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response
}

const mockProposal: AgentProposal = {
  id: 'prop-1',
  tenant_id: 'tenant-1',
  trace_id: 'trace-1',
  action_type: 'workshop_order.add_line',
  tier: 'PROPOSE',
  status: 'PENDING',
  payload_json: { order_id: 'wo-1' },
  effective_summary: {
    target_type: 'WorkshopOrder',
    target_id: 'wo-1',
    amount_eur: null,
  },
  workshop_order_summary: null,
  subject_context: null,
  preview_json: { description: 'Brake pads' },
  created_by_agent: null,
  decided_by: null,
  decided_by_name: null,
  decided_by_email: null,
  decided_at: null,
  reason: null,
  reason_code: null,
  approval_blocked_code: null,
  expires_at: '2026-10-05T12:00:00.000Z',
  created_at: '2026-10-04T12:00:00.000Z',
  updated_at: '2026-10-04T12:00:00.000Z',
}

describe('agent-proposals api hooks', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('keeps the HTTP status and request reference when approving fails', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(
      createJsonResponse({ requestId: 'req-approval' }, false, 500),
    )
    const wrapper = createWrapper(createQueryClient())
    const { result } = renderHook(() => useApproveAgentProposal(), { wrapper })

    await expect(result.current.mutateAsync('prop-1')).rejects.toMatchObject({
      status: 500,
      data: { requestId: 'req-approval' },
    })
  })

  describe('agentProposalKeys', () => {
    it('generates consistent structured query keys', () => {
      expect(agentProposalKeys.all).toEqual(['agent-proposals'])
      expect(agentProposalKeys.lists()).toEqual(['agent-proposals', 'list'])
      expect(agentProposalKeys.list({ status: 'PENDING', limit: 10 })).toEqual([
        'agent-proposals',
        'list',
        { status: 'PENDING', limit: 10 },
      ])
      expect(agentProposalKeys.details()).toEqual(['agent-proposals', 'detail'])
      expect(agentProposalKeys.detail('prop-123')).toEqual([
        'agent-proposals',
        'detail',
        'prop-123',
      ])
    })
  })

  describe('chunkAgentProposalIds', () => {
    it('splits ids into batches of at most 100', () => {
      const ids = Array.from({ length: 205 }, (_, index) => `id-${index}`)
      const chunks = chunkAgentProposalIds(ids)
      expect(chunks).toHaveLength(3)
      expect(chunks[0]).toHaveLength(100)
      expect(chunks[1]).toHaveLength(100)
      expect(chunks[2]).toHaveLength(5)
    })
  })

  describe('useAgentProposalsByIds', () => {
    it('fetches each id batch and merges proposal rows', async () => {
      const ids = Array.from({ length: 101 }, (_, index) => `prop-${index}`)
      const firstBatch = ids.slice(0, 100).map((id) => ({
        ...mockProposal,
        id,
      }))
      const secondBatch = [{ ...mockProposal, id: ids[100] }]

      vi.mocked(fetchWithAuth)
        .mockResolvedValueOnce(createJsonResponse({ data: firstBatch }))
        .mockResolvedValueOnce(createJsonResponse({ data: secondBatch }))

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useAgentProposalsByIds(ids), {
        wrapper,
      })

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false)
      })

      expect(fetchWithAuth).toHaveBeenCalledTimes(2)
      expect(result.current.data?.data).toHaveLength(101)
      expect(result.current.isError).toBe(false)
    })
  })

  describe('useAgentProposals', () => {
    it('fetches proposals without filters', async () => {
      const mockResponse: AgentProposalListResponse = {
        data: [mockProposal],
        total: 1,
        next_cursor: null,
      }

      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(mockResponse),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useAgentProposals(), { wrapper })

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true)
      })

      expect(fetchWithAuth).toHaveBeenCalledWith('/api/agent-proposals')
      expect(result.current.data).toEqual({ data: [mockProposal], total: 1 })
      expect(result.current.hasNextPage).toBe(false)
    })

    it('fetches proposals with status and limit query params', async () => {
      const mockResponse: AgentProposalListResponse = {
        data: [mockProposal],
        total: 1,
        next_cursor: null,
      }

      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(mockResponse),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(
        () => useAgentProposals({ status: 'PENDING', limit: 20 }),
        { wrapper },
      )

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true)
      })

      expect(fetchWithAuth).toHaveBeenCalledWith(
        '/api/agent-proposals?status=PENDING&limit=20',
      )
      expect(result.current.data).toEqual({ data: [mockProposal], total: 1 })
      expect(result.current.hasNextPage).toBe(false)
    })

    it('AUT-2800: appends the older page and keeps the total of the first', async () => {
      const older = { ...mockProposal, id: 'prop-2' }
      vi.mocked(fetchWithAuth)
        .mockResolvedValueOnce(createJsonResponse({ data: [mockProposal], total: 2, next_cursor: 'c1' }))
        .mockResolvedValueOnce(createJsonResponse({ data: [older], total: null, next_cursor: null }))
      const { result } = renderHook(() => useAgentProposals({ limit: 1 }), {
        wrapper: createWrapper(createQueryClient()),
      })
      await waitFor(() => expect(result.current.hasNextPage).toBe(true))

      await result.current.fetchNextPage()

      await waitFor(() => expect(result.current.data?.data).toEqual([mockProposal, older]))
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/agent-proposals?limit=1&cursor=c1')
      expect(result.current.data?.total).toBe(2)
      expect(result.current.hasNextPage).toBe(false)
    })

    it('AUT-2800: a failed older page is not a failed list', async () => {
      vi.mocked(fetchWithAuth)
        .mockResolvedValueOnce(createJsonResponse({ data: [mockProposal], total: 2, next_cursor: 'c1' }))
        .mockResolvedValue(createJsonResponse({}, false, 500))
      const { result } = renderHook(() => useAgentProposals({ limit: 1 }), {
        wrapper: createWrapper(createQueryClient()),
      })
      await waitFor(() => expect(result.current.hasNextPage).toBe(true))

      await result.current.fetchNextPage()

      await waitFor(() => expect(result.current.isFetchNextPageError).toBe(true))
      expect(result.current.isError).toBe(false)
      expect(result.current.data?.data).toEqual([mockProposal])
    })

    it('handles query error', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(
          { code: 'NOT_A_REAL_CODE', message: 'Unauthorized supervisor access' },
          false,
          401,
        ),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useAgentProposals(), { wrapper })

      await waitFor(() => {
        expect(result.current.isError).toBe(true)
      })

      expect(result.current.error?.message).toBe('Agenten-Vorschläge konnten nicht geladen werden')
      expect(result.current.error?.message).not.toContain('Unauthorized supervisor access')
    })
  })

  describe('useApproveAgentProposal', () => {
    it('AUT-2787: refreshes proposal queries after a failed approve', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse({ message: 'Proposal expired' }, false, 422),
      )
      const queryClient = createQueryClient()
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = renderHook(() => useApproveAgentProposal(), {
        wrapper: createWrapper(queryClient),
      })

      await expect(result.current.mutateAsync('prop-1')).rejects.toThrow()

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: agentProposalKeys.all })
    })

    it('AUT-2802: drops a cached estimate, so a follow-up link is not checked against the old one', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse(mockProposal))
      const queryClient = createQueryClient()
      const estimateKey = [...estimateQueryRoots.estimates, 'order', 'wo-1']
      queryClient.setQueryData(estimateKey, { overrun_warning: null })
      const { result } = renderHook(() => useApproveAgentProposal(), { wrapper: createWrapper(queryClient) })

      await result.current.mutateAsync('prop-1')

      expect(queryClient.getQueryData(estimateKey)).toBeUndefined()
    })

    it('approves proposal and invalidates proposal and action queries', async () => {
      const approvedProposal: AgentProposal = {
        ...mockProposal,
        status: 'EXECUTED',
        decided_by: 'user-1',
        decided_at: '2026-10-04T12:05:00.000Z',
      }

      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(approvedProposal),
      )

      const queryClient = createQueryClient()
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useApproveAgentProposal(), {
        wrapper,
      })

      await result.current.mutateAsync('prop-1')

      expect(fetchWithAuth).toHaveBeenCalledWith(
        '/api/agent-proposals/prop-1/approve',
        {
          method: 'POST',
        },
      )
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: agentProposalKeys.all,
      })
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: agentActionKeys.all,
      })
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: agentSupervisionTriageKeys.all,
      })
    })

    it('handles approve failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(
          { code: 'NOT_A_REAL_CODE', message: 'Action requires human execution' },
          false,
          409,
        ),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useApproveAgentProposal(), {
        wrapper,
      })

      await expect(result.current.mutateAsync('prop-1')).rejects.toThrow(
        'Fehler beim Genehmigen des Vorschlags',
      )
      await expect(result.current.mutateAsync('prop-1')).rejects.not.toThrow(
        'Action requires human execution',
      )
    })
  })

  describe('useRejectAgentProposal', () => {
    it('rejects proposal with reason and invalidates proposal and action queries', async () => {
      const rejectedProposal: AgentProposal = {
        ...mockProposal,
        status: 'REJECTED',
        decided_by: 'user-1',
        decided_at: '2026-10-04T12:05:00.000Z',
        reason: 'Customer cancelled requested repair',
      }

      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(rejectedProposal),
      )

      const queryClient = createQueryClient()
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useRejectAgentProposal(), { wrapper })

      await result.current.mutateAsync({
        id: 'prop-1',
        reason: 'Customer cancelled requested repair',
      })

      expect(fetchWithAuth).toHaveBeenCalledWith(
        '/api/agent-proposals/prop-1/reject',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason: 'Customer cancelled requested repair',
          }),
        },
      )
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: agentProposalKeys.all,
      })
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: agentActionKeys.all,
      })
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: agentSupervisionTriageKeys.all,
      })
    })

    it('AUT-2787: refreshes proposal queries after a failed reject', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse({ message: 'Proposal already decided' }, false, 409),
      )
      const queryClient = createQueryClient()
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = renderHook(() => useRejectAgentProposal(), {
        wrapper: createWrapper(queryClient),
      })

      await expect(result.current.mutateAsync({ id: 'prop-1' })).rejects.toThrow()

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: agentProposalKeys.all })
    })

    it('handles reject failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse({ code: 'NOT_A_REAL_CODE', message: 'Proposal already rejected' }, false, 409),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)

      const { result } = renderHook(() => useRejectAgentProposal(), { wrapper })

      await expect(
        result.current.mutateAsync({ id: 'prop-1', reason: 'Too late' }),
      ).rejects.toThrow('Fehler beim Ablehnen des Vorschlags')
      await expect(
        result.current.mutateAsync({ id: 'prop-1', reason: 'Too late' }),
      ).rejects.not.toThrow('Proposal already rejected')
    })
  })
})
