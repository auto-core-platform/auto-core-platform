import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  useAgentProposals,
  useAgentProposalsByIds,
  useApproveAgentProposal,
  useBatchApplyAgentProposals,
  useRejectAgentProposal,
} from '@/api/agent-proposals'
import { accessForRole } from '@/access/test-access'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useAgentSupervisionTriage } from '@/api/agent-supervision-triage'
import deAgent from '../../../../../../locales/de/agent.json'
import { ApprovalsTab } from './ApprovalsTab'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/features/actions/use-action-access', () => ({
  useActionAccess: vi.fn(),
}))

vi.mock('@/api/agent-proposals', () => ({
  useBatchApplyAgentProposals: vi.fn(),
  useAgentProposals: vi.fn(),
  useAgentProposalsByIds: vi.fn(),
  useApproveAgentProposal: vi.fn(),
  useRejectAgentProposal: vi.fn(),
}))

vi.mock('@/api/agent-supervision-triage', () => ({
  useAgentSupervisionTriage: vi.fn(),
}))

const mutateApprove = vi.fn()
const mutateReject = vi.fn()
const mutateBatch = vi.fn()
const refetchProposals = vi.fn()
const refetchTriage = vi.fn()
const fetchMoreTriage = vi.fn()

type Overrides = Record<string, unknown>

const proposal = (overrides: Overrides = {}) => ({
  id: 'prop-1',
  tenant_id: 'tenant-1',
  trace_id: '11111111-1111-1111-1111-111111111111',
  action_type: 'sales_order.apply_discount',
  tier: 'PROPOSE',
  status: 'PENDING',
  created_by_agent: null,
  payload_json: {
    agent_id: 'sales-agent',
    entity_type: 'SalesOrder',
    entity_id: 'so-123',
    amount_cents: 15000,
  },
  effective_summary: {
    target_type: 'SalesOrder',
    target_id: 'so-123',
    amount_eur: 150,
  },
  workshop_order_summary: null,
  preview_json: null,
  decided_by: null,
  decided_by_name: null,
  decided_by_email: null,
  decided_at: null,
  reason: null,
  expires_at: '2026-10-11T12:00:00.000Z',
  created_at: '2026-10-04T12:00:00.000Z',
  updated_at: '2026-10-04T12:00:00.000Z',
  ...overrides,
})

const triageItem = (overrides: Overrides = {}) => ({
  kind: 'OVERDUE_LOANER',
  entity_id: 'loaner-1',
  site_id: 'site-1',
  reason: 'LOANER_RETURN_OVERDUE',
  created_at: '2026-10-03T08:00:00.000Z',
  due_at: null,
  record_link: '/loaners/loaner-1',
  allowed_action: 'OPEN_RECORD',
  ...overrides,
})

const pendingTriage = (proposals: Array<{ id: string; status: string }>) =>
  proposals
    .filter((p) => p.status === 'PENDING')
    .map((p) => triageItem({ kind: 'PENDING_APPROVAL', entity_id: p.id, reason: 'AGENT_PROPOSAL_PENDING' }))

interface SetupOptions {
  proposals?: Array<{ id: string; status: string }>
  triageItems?: unknown[]
  triage?: Overrides
  byIds?: Overrides
  all?: Overrides
  approve?: Overrides
  reject?: Overrides
  batch?: Overrides
  role?: Parameters<typeof accessForRole>[0]
}

function setupHooks({
  proposals = [],
  triageItems = pendingTriage(proposals),
  triage = {},
  byIds = {},
  all = {},
  approve = {},
  reject = {},
  batch = {},
  role = 'OWNER',
}: SetupOptions = {}) {
  vi.mocked(useActionAccess).mockReturnValue(accessForRole(role))
  vi.mocked(useBatchApplyAgentProposals).mockReturnValue({
    mutateAsync: mutateBatch,
    isPending: false,
    ...batch,
  } as unknown as ReturnType<typeof useBatchApplyAgentProposals>)
  vi.mocked(useAgentSupervisionTriage).mockReturnValue({
    data: { data: triageItems, next_cursor: null },
    isLoading: false,
    isError: false,
    isFetchNextPageError: false,
    fetchNextPage: fetchMoreTriage,
    refetch: refetchTriage,
    ...triage,
  } as unknown as ReturnType<typeof useAgentSupervisionTriage>)
  vi.mocked(useAgentProposalsByIds).mockReturnValue({
    data: { data: proposals },
    isLoading: false,
    isError: false,
    refetch: refetchProposals,
    ...byIds,
  } as unknown as ReturnType<typeof useAgentProposalsByIds>)
  vi.mocked(useAgentProposals).mockReturnValue({
    data: { data: proposals },
    isLoading: false,
    isError: false,
    refetch: refetchProposals,
    ...all,
  } as unknown as ReturnType<typeof useAgentProposals>)
  vi.mocked(useApproveAgentProposal).mockReturnValue({
    mutateAsync: mutateApprove,
    isPending: false,
    variables: undefined,
    ...approve,
  } as unknown as ReturnType<typeof useApproveAgentProposal>)
  vi.mocked(useRejectAgentProposal).mockReturnValue({
    mutateAsync: mutateReject,
    isPending: false,
    ...reject,
  } as unknown as ReturnType<typeof useRejectAgentProposal>)
}

function renderTabAt(url: string, options: SetupOptions = {}) {
  setupHooks(options)
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ApprovalsTab />
      <LocationProbe />
    </MemoryRouter>,
  )
}

function LocationProbe() {
  return <div data-testid="location">{useLocation().search}</div>
}

describe('ApprovalsTab history search and filters (AUT-1246)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    cleanup()
  })

  it('shows no history filters in the pending view', () => {
    renderTabAt('/agent/supervision', { proposals: [proposal()] })
    expect(screen.queryByTestId('approvals-history-filters')).not.toBeInTheDocument()
  })

  it('writes the search and status filter to the URL and queries the server with them', async () => {
    renderTabAt('/agent/supervision?view=all')

    fireEvent.change(screen.getByTestId('approvals-search-input'), { target: { value: 'WO-2026-0001' } })
    fireEvent.click(screen.getByTestId('history-status-REJECTED'))

    await waitFor(() =>
      expect(useAgentProposals).toHaveBeenLastCalledWith(
        { limit: 100, status: 'REJECTED', q: 'WO-2026-0001' },
        true,
      ),
    )
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('q=WO-2026-0001'))
    expect(screen.getByTestId('location')).toHaveTextContent('status=REJECTED')
    expect(screen.getByTestId('history-status-REJECTED')).toHaveAttribute('data-state', 'on')
  })

  it('restores search, status and period from the URL', () => {
    renderTabAt('/agent/supervision?view=all&q=Bremse&status=APPROVED&period=30d')

    expect(screen.getByTestId('approvals-search-input')).toHaveValue('Bremse')
    expect(screen.getByTestId('history-status-APPROVED')).toHaveAttribute('data-state', 'on')
    expect(screen.getByTestId('history-period-30d')).toHaveAttribute('data-state', 'on')
    expect(useAgentProposals).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 100, status: 'APPROVED', q: 'Bremse', created_from: expect.any(String) }),
      true,
    )
  })

  it('shows the rejection reason on rejected proposals', () => {
    renderTabAt('/agent/supervision?view=all&status=REJECTED', {
      proposals: [proposal({ id: 'p-rej', status: 'REJECTED', reason: 'Kunde lehnt ab' })],
    })

    expect(screen.getByTestId('rejection-reason-p-rej')).toHaveTextContent(
      `${deAgent.approvals.history.rejectionReason}: Kunde lehnt ab`,
    )
  })

  it('shows the filtered empty state and resets all filters', () => {
    renderTabAt('/agent/supervision?view=all&q=unbekannt&status=EXPIRED', { proposals: [] })

    expect(screen.getByTestId('approvals-empty-state')).toHaveTextContent(deAgent.approvals.history.noResults)
    fireEvent.click(screen.getByTestId('history-reset-btn'))

    expect(screen.getByTestId('location')).toHaveTextContent('?view=all')
    expect(screen.getByTestId('location')).not.toHaveTextContent('status=')
    expect(screen.getByTestId('approvals-search-input')).toHaveValue('')
  })

  it('shows the load error state when the filtered query fails', () => {
    renderTabAt('/agent/supervision?view=all&q=x', { all: { isError: true, data: undefined } })
    expect(screen.getByTestId('approvals-error-state')).toBeInTheDocument()
  })

  it('drops the filters when switching back to pending only', () => {
    renderTabAt('/agent/supervision?view=all&q=x&status=REJECTED')
    fireEvent.click(screen.getByTestId('filter-pending-btn'))
    expect(screen.getByTestId('location')).toHaveTextContent('')
    expect(screen.queryByTestId('approvals-history-filters')).not.toBeInTheDocument()
  })
})
