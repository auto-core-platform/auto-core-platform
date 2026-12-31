import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  useAgentProposals,
  useAgentProposalsByIds,
  useApproveAgentProposal,
  useBatchApplyAgentProposals,
  useRejectAgentProposal,
  useResubmitAgentProposal,
  fetchAgentProposalsList,
  useCompleteAgentProposal,
} from '@/api/agent-proposals'
import { getSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { accessForRole } from '@/access/test-access'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useAgentSupervisionTriage } from '@/api/agent-supervision-triage'
import { statusClassMap } from '@/components/status/status-class-map'
import { formatStatusLabel } from '@/components/status/StatusBadge'
import { formatDate, formatDateTime, formatNumber } from '@/lib/format'
import {
  formattedCurrencyLabelPattern,
  formattedCurrencyPattern,
} from '@/test/format-assertions'
import deAgent from '../../../../../../locales/de/agent.json'
import { formatDefaultSupervisionChangeLabel } from '../agent-proposal-change-preview'
import { ApprovalsTab } from './ApprovalsTab'

const mutateSeen = vi.hoisted(() => vi.fn())
const mutateSite = vi.hoisted(() => vi.fn())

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
  useResubmitAgentProposal: vi.fn(),
  fetchAgentProposalsList: vi.fn(),
  useCompleteAgentProposal: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})

vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-1' }, { id: 'site-2' }] }),
  useSetActiveSite: () => ({ mutate: mutateSite, isPending: false }),
}))

vi.mock('@/api/agent-supervision-triage', () => ({
  useAgentSupervisionTriage: vi.fn(),
  useMarkTriageSeen: () => ({ mutate: mutateSeen, isPending: false }),
}))

const mutateApprove = vi.fn()
const mutateReject = vi.fn()
const mutateBatch = vi.fn()
const mutateResubmit = vi.fn()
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
  subject_context: null,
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

const lineProposal = (payload: Record<string, unknown>, overrides: Overrides = {}) =>
  proposal({
    id: 'line-prop',
    action_type: 'workshop_order.propose_line',
    payload_json: payload,
    effective_summary: {
      target_type: 'WorkshopOrder',
      target_id: 'order-1',
      amount_eur: 1,
    },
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
  vi.mocked(useResubmitAgentProposal).mockReturnValue({
    mutateAsync: mutateResubmit,
    isPending: false,
    variables: undefined,
  } as unknown as ReturnType<typeof useResubmitAgentProposal>)
  vi.mocked(useRejectAgentProposal).mockReturnValue({
    mutateAsync: mutateReject,
    isPending: false,
    ...reject,
  } as unknown as ReturnType<typeof useRejectAgentProposal>)
}

function renderTab(options: SetupOptions = {}, props: { onSelectTraceId?: (id: string) => void } = {}) {
  setupHooks(options)
  return render(
    <MemoryRouter>
      <ApprovalsTab {...props} />
    </MemoryRouter>,
  )
}

function LocationProbe() {
  return <div data-testid="location">{useLocation().search}</div>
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

const showAll = () => fireEvent.click(screen.getByTestId('filter-all-btn'))
const card = (id: string) => within(screen.getByTestId(`proposal-card-${id}`))

describe('ApprovalsTab characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateApprove.mockResolvedValue({})
    mutateReject.mockResolvedValue({})
  })

  afterEach(() => {
    cleanup()
  })

  describe('data hooks and filter', () => {
    it('queries triage and pending proposals by id in pending mode', () => {
      renderTab({ proposals: [proposal({ id: 'p-a' }), proposal({ id: 'p-b' })] })

      expect(useAgentSupervisionTriage).toHaveBeenLastCalledWith({ limit: 50 }, true)
      expect(useAgentProposalsByIds).toHaveBeenLastCalledWith(['p-a', 'p-b'], {
        status: 'PENDING',
        enabled: true,
      })
      expect(useAgentProposals).toHaveBeenLastCalledWith({ limit: 100 }, false)
      expect(screen.getByTestId('triage-inbox-list')).toBeInTheDocument()
    })

    it('does not enable the by-id query when triage lists no pending approvals', () => {
      renderTab({ triageItems: [triageItem()] })

      expect(useAgentProposalsByIds).toHaveBeenLastCalledWith([], {
        status: 'PENDING',
        enabled: false,
      })
    })

    it('shows pending proposals whose triage row has no site', () => {
      renderTab({
        proposals: [proposal({ id: 'p-tenant' })],
        triageItems: [
          triageItem({
            kind: 'PENDING_APPROVAL',
            entity_id: 'p-tenant',
            site_id: null,
            reason: 'AGENT_PROPOSAL_PENDING',
          }),
        ],
      })
      expect(screen.getByTestId('proposal-card-p-tenant')).toBeInTheDocument()
      expect(screen.getByTestId('approve-btn-p-tenant')).toBeEnabled()
      expect(screen.getByTestId('reject-btn-p-tenant')).toBeEnabled()
    })

    it('switches to the all-status list and back', () => {
      renderTab({
        proposals: [
          proposal({ id: 'p-a' }),
          proposal({ id: 'p-done', status: 'APPROVED' }),
        ],
        triageItems: [
          triageItem({ kind: 'PENDING_APPROVAL', entity_id: 'p-a' }),
          triageItem(),
        ],
      })
      expect(screen.getByTestId('triage-card-OVERDUE_LOANER-loaner-1')).toBeInTheDocument()
      expect(screen.queryByTestId('proposal-card-p-done')).not.toBeInTheDocument()

      showAll()

      expect(useAgentSupervisionTriage).toHaveBeenLastCalledWith({ limit: 50 }, false)
      expect(useAgentProposals).toHaveBeenLastCalledWith({ limit: 100 }, true)
      expect(useAgentProposalsByIds).toHaveBeenLastCalledWith(['p-a'], {
        status: 'PENDING',
        enabled: false,
      })
      expect(screen.getByTestId('proposals-list')).toBeInTheDocument()
      expect(screen.queryByTestId('triage-inbox-list')).not.toBeInTheDocument()
      expect(screen.queryByTestId('triage-card-OVERDUE_LOANER-loaner-1')).not.toBeInTheDocument()
      expect(screen.getByTestId('proposal-card-p-a')).toBeInTheDocument()
      expect(screen.getByTestId('proposal-card-p-done')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('filter-pending-btn'))

      expect(screen.getByTestId('triage-inbox-list')).toBeInTheDocument()
      expect(screen.queryByTestId('proposal-card-p-done')).not.toBeInTheDocument()
    })
  })

  describe('loading, error and empty states', () => {
    it('shows loading in pending mode while triage or the pending proposals load, and hides the list', () => {
      const proposals = [proposal()]
      renderTab({ proposals, triage: { isLoading: true } })
      expect(screen.getByText(deAgent.common.loading)).toBeInTheDocument()
      expect(screen.queryByTestId('triage-inbox-list')).not.toBeInTheDocument()
      expect(screen.queryByTestId('approvals-empty-state')).not.toBeInTheDocument()
      cleanup()

      renderTab({ proposals, byIds: { isLoading: true } })
      expect(screen.getByText(deAgent.common.loading)).toBeInTheDocument()
      expect(screen.queryByTestId('triage-inbox-list')).not.toBeInTheDocument()
    })

    // Regression: the loading state was a spinning icon with text instead of a skeleton.
    it('WHEN the approvals are loading THEN a Skeleton is shown instead of a spinner', () => {
      const { container } = renderTab({ proposals: [proposal()], triage: { isLoading: true } })

      expect(screen.getByRole('status')).toHaveTextContent(deAgent.common.loading)
      expect(container.querySelector('.animate-pulse')).not.toBeNull()
      expect(container.querySelector('.animate-spin')).toBeNull()
    })

    it('ignores triage loading in all mode and only waits for the proposals', () => {
      renderTab({ proposals: [proposal()], triage: { isLoading: true } })
      showAll()
      expect(screen.queryByText(deAgent.common.loading)).not.toBeInTheDocument()
      expect(screen.getByTestId('proposals-list')).toBeInTheDocument()
      cleanup()

      renderTab({ proposals: [proposal()], all: { isLoading: true } })
      showAll()
      expect(screen.getByText(deAgent.common.loading)).toBeInTheDocument()
      expect(screen.queryByTestId('proposals-list')).not.toBeInTheDocument()
    })

    it('shows the inbox error when triage fails in pending mode and retry refetches both queries', () => {
      renderTab({ proposals: [proposal()], triage: { isError: true } })

      const errorState = within(screen.getByTestId('approvals-error-state'))
      expect(errorState.getByText(deAgent.approvals.triageLoadError)).toBeInTheDocument()
      expect(screen.queryByTestId('triage-inbox-list')).not.toBeInTheDocument()
      expect(screen.queryByTestId('approvals-empty-state')).not.toBeInTheDocument()
      expect(screen.queryByTestId('approvals-triage-page-error-state')).not.toBeInTheDocument()
      expect(screen.queryByTestId('approvals-proposals-error-state')).not.toBeInTheDocument()

      fireEvent.click(errorState.getByRole('button', { name: deAgent.common.retry }))

      expect(refetchProposals).toHaveBeenCalledTimes(1)
      expect(refetchTriage).toHaveBeenCalledTimes(1)
    })

    it('shows the generic error in all mode when the proposals fail, ignoring triage errors', () => {
      renderTab({ proposals: [proposal()], triage: { isError: true } })
      showAll()
      expect(screen.queryByTestId('approvals-error-state')).not.toBeInTheDocument()
      cleanup()

      renderTab({ proposals: [proposal()], all: { isError: true } })
      showAll()

      const errorState = within(screen.getByTestId('approvals-error-state'))
      expect(errorState.getByText(deAgent.common.error)).toBeInTheDocument()
      expect(screen.queryByTestId('approvals-empty-state')).not.toBeInTheDocument()

      fireEvent.click(errorState.getByRole('button', { name: deAgent.common.retry }))

      expect(refetchProposals).toHaveBeenCalledTimes(1)
      expect(refetchTriage).not.toHaveBeenCalled()
    })

    it('refreshes both queries in pending mode and only the proposals in all mode', () => {
      renderTab({ proposals: [proposal()] })
      const refresh = () =>
        fireEvent.click(
          within(screen.getByTestId('approvals-tab')).getByRole('button', {
            name: deAgent.common.refresh,
          }),
        )

      refresh()
      expect(refetchProposals).toHaveBeenCalledTimes(1)
      expect(refetchTriage).toHaveBeenCalledTimes(1)

      showAll()
      refresh()
      expect(refetchProposals).toHaveBeenCalledTimes(2)
      expect(refetchTriage).toHaveBeenCalledTimes(1)
    })

    it('shows a retry for a failed triage page that fetches the next page', () => {
      renderTab({ proposals: [proposal()], triage: { isFetchNextPageError: true } })

      const banner = within(screen.getByTestId('approvals-triage-page-error-state'))
      expect(banner.getByText(deAgent.approvals.triagePageLoadError)).toBeInTheDocument()
      expect(screen.getByTestId('proposal-card-prop-1')).toBeInTheDocument()

      fireEvent.click(banner.getByRole('button', { name: deAgent.common.retry }))

      expect(fetchMoreTriage).toHaveBeenCalledTimes(1)
      expect(refetchTriage).not.toHaveBeenCalled()
    })

    it('hides the triage page error in all mode', () => {
      renderTab({ proposals: [proposal()], triage: { isFetchNextPageError: true } })
      showAll()

      expect(screen.queryByTestId('approvals-triage-page-error-state')).not.toBeInTheDocument()
    })

    it('retries only the proposals from the scoped proposals error', () => {
      renderTab({
        triageItems: [triageItem()],
        byIds: { isError: true },
      })

      const banner = within(screen.getByTestId('approvals-proposals-error-state'))
      expect(banner.getByText(deAgent.approvals.proposalsLoadError)).toBeInTheDocument()
      expect(screen.getByTestId('triage-card-OVERDUE_LOANER-loaner-1')).toBeInTheDocument()

      fireEvent.click(banner.getByRole('button', { name: deAgent.common.retry }))

      expect(refetchProposals).toHaveBeenCalledTimes(1)
      expect(refetchTriage).not.toHaveBeenCalled()
    })

    it('shows the empty inbox in all mode when there are no proposals', () => {
      renderTab({ proposals: [] })
      showAll()

      const empty = within(screen.getByTestId('approvals-empty-state'))
      expect(empty.getByText(deAgent.approvals.emptyState)).toBeInTheDocument()
      expect(empty.getByText(deAgent.approvals.emptyStateDesc)).toBeInTheDocument()
      expect(screen.queryByTestId('proposals-list')).not.toBeInTheDocument()
    })
  })

  describe('triage cards', () => {
    it.each([
      ['OVERDUE_LOANER', 'LOANER_RETURN_OVERDUE', 'OUT_OF_STOCK'],
      ['OVERDUE_LOANER', 'LOANER_NOT_PICKED_UP', 'OUT_OF_STOCK'],
      ['CUSTOMER_WAITING', 'WORKSHOP_TASK_WAITING_CUSTOMER', 'WAITING_CUSTOMER'],
      ['CUSTOMER_DECISION', 'CUSTOMER_ESTIMATE_DECIDED', 'IN_PROGRESS'],
      ['SOMETHING_NEW', 'ESTIMATE_AWAITING_CUSTOMER_RESPONSE', 'PENDING'],
    ])('renders %s with the %s reason as a %s badge', (kind, reason, status) => {
      renderTab({ triageItems: [triageItem({ kind, reason, entity_id: 'x-1' })] })

      const reasonLabel =
        deAgent.approvals.triageReason[reason as keyof typeof deAgent.approvals.triageReason]
      const triageCard = screen.getByTestId(`triage-card-${kind}-x-1`)
      expect(triageCard).toHaveAttribute('aria-label', reasonLabel)
      const badge = within(triageCard).getByText(reasonLabel)
      statusClassMap[status].split(' ').forEach((cls) => expect(badge).toHaveClass(cls))
    })

    it('falls back to the raw reason code when there is no translation', () => {
      renderTab({ triageItems: [triageItem({ reason: 'BRAND_NEW_REASON' })] })

      const triageCard = screen.getByTestId('triage-card-OVERDUE_LOANER-loaner-1')
      expect(triageCard).toHaveAttribute('aria-label', 'BRAND_NEW_REASON')
      expect(within(triageCard).getByText('BRAND_NEW_REASON')).toBeInTheDocument()
    })

    it('shows the created time, a due time only when set, and links to the record', () => {
      const createdAt = '2026-10-03T08:00:00.000Z'
      const dueAt = '2026-10-09T10:30:00.000Z'
      renderTab({
        triageItems: [
          triageItem({ entity_id: 'with-due', due_at: dueAt, created_at: createdAt, record_link: '/loaners/with-due' }),
          triageItem({ entity_id: 'no-due', due_at: null, created_at: createdAt }),
        ],
      })

      const withDue = screen.getByTestId('triage-card-OVERDUE_LOANER-with-due')
      expect(withDue).toHaveTextContent(
        `${formatDateTime(createdAt)} · ${deAgent.approvals.dueAt} ${formatDateTime(dueAt)}`,
      )
      const link = within(withDue).getByTestId('triage-open-with-due')
      expect(link).toHaveAttribute('href', '/loaners/with-due')
      expect(link).toHaveTextContent(deAgent.approvals.openReturn)
      expect(link.className).toContain('pointer-coarse:min-h-11')

      const noDue = screen.getByTestId('triage-card-OVERDUE_LOANER-no-due')
      expect(noDue).toHaveTextContent(formatDateTime(createdAt))
      expect(noDue).not.toHaveTextContent(deAgent.approvals.dueAt)
    })

    const subject = {
      customer_name: 'Lena Muster',
      customer_phone: '+43 660 111 22 33',
      vehicle_plate: 'W-AB 1',
      order_number: 'WO-1',
      loaner_name: 'Ersatzwagen 1',
      loaner_plate: 'W-LO 1',
    }

    it('names the subject, offers the phone number and labels a not-picked-up loaner', () => {
      renderTab({
        triageItems: [
          triageItem({ reason: 'LOANER_NOT_PICKED_UP', due_at: new Date().toISOString(), subject }),
        ],
      })

      const hint = screen.getByTestId('triage-card-OVERDUE_LOANER-loaner-1')
      for (const text of ['Lena Muster', 'W-AB 1', 'WO-1', 'Ersatzwagen 1 · W-LO 1', deAgent.approvals.triageReason.LOANER_NOT_PICKED_UP, deAgent.approvals.age.notPickedUpToday]) {
        expect(hint).toHaveTextContent(text)
      }
      expect(within(hint).getByRole('link', { name: '+43 660 111 22 33' })).toHaveAttribute('href', 'tel:+436601112233')
      expect(within(hint).getByTestId('triage-open-loaner-1')).toHaveTextContent(deAgent.approvals.openReservation)
    })

    it('offers the site switch instead of a dead link for a loaner of another site', () => {
      renderTab({
        triageItems: [triageItem({ site_id: 'site-2', subject: { ...subject, other_site_name: 'Graz' } })],
      })

      const hint = screen.getByTestId('triage-card-OVERDUE_LOANER-loaner-1')
      expect(hint).toHaveTextContent('Graz')
      expect(within(hint).queryByTestId('triage-open-loaner-1')).not.toBeInTheDocument()
      fireEvent.click(within(hint).getByTestId('switch-site-btn-loaner-1'))
      expect(mutateSite).toHaveBeenCalledWith('site-2', expect.anything())
    })

    it('marks a hint as seen from the card', () => {
      renderTab({ triageItems: [triageItem({ kind: 'CUSTOMER_DECISION', entity_id: 'notice-1', reason: 'CUSTOMER_ESTIMATE_APPROVED', subject })] })

      fireEvent.click(screen.getByTestId('triage-seen-notice-1'))

      expect(mutateSeen).toHaveBeenCalledWith({ kind: 'CUSTOMER_DECISION', entity_id: 'notice-1' }, expect.anything())
    })

    it('publishes "mark as seen" for Cmd+K and runs it for the chosen hint', () => {
      renderTab({ triageItems: [triageItem({ kind: 'CUSTOMER_WAITING', entity_id: 'task-1', subject })] })

      const palette = renderHook(() => useMountedPageActions())
      const action = palette.result.current.find((item) => item.id === 'agentSupervision.markSeen')
      expect(action?.children).toHaveLength(1)
      action!.children![0]!.onSelect()

      expect(mutateSeen).toHaveBeenCalledWith({ kind: 'CUSTOMER_WAITING', entity_id: 'task-1' }, expect.anything())
    })

    it('keeps the triage order and drops a pending approval whose proposal is missing', () => {
      renderTab({
        proposals: [proposal({ id: 'p-b' })],
        triageItems: [
          triageItem({ kind: 'PENDING_APPROVAL', entity_id: 'p-missing' }),
          triageItem({ entity_id: 'first' }),
          triageItem({ kind: 'PENDING_APPROVAL', entity_id: 'p-b' }),
          triageItem({ kind: 'CUSTOMER_WAITING', entity_id: 'last' }),
        ],
      })

      const ids = within(screen.getByTestId('triage-inbox-list'))
        .getAllByTestId(/triage-card-|proposal-card-/)
        .map((node) => node.getAttribute('data-testid'))
      expect(ids).toEqual([
        'triage-card-OVERDUE_LOANER-first',
        'proposal-card-p-b',
        'triage-card-CUSTOMER_WAITING-last',
      ])
    })
  })

  describe('proposal card header and actions', () => {
    it('shows action, tier and status badges, created time and the agent name', () => {
      renderTab({ proposals: [proposal({ created_by_agent: 'mcp:qa-agent' })] })

      const c = card('prop-1')
      expect(c.getByText(deAgent.actionTypes.sales_order_apply_discount.label)).toBeInTheDocument()
      expect(c.queryByText('sales_order.apply_discount')).not.toBeInTheDocument()
      expect(c.getByText(formatStatusLabel('PROPOSE'))).toBeInTheDocument()
      expect(c.getByText(formatStatusLabel('PENDING'))).toBeInTheDocument()
      expect(c.getByText('mcp:qa-agent')).toBeInTheDocument()
      expect(c.queryByTestId('proposal-id-prop-1')).not.toBeInTheDocument()
      expect(c.getByText(formatDateTime('2026-10-04T12:00:00.000Z'))).toBeInTheDocument()
    })

    it('offers approve and reject for a pending PROPOSE proposal without the human-only hints', () => {
      renderTab({ proposals: [proposal()] })

      const c = card('prop-1')
      expect(c.getByTestId('approve-btn-prop-1')).toHaveTextContent(deAgent.approvals.approve)
      expect(c.getByTestId('approve-btn-prop-1')).toBeEnabled()
      expect(c.getByTestId('reject-btn-prop-1')).toHaveTextContent(deAgent.approvals.reject)
      expect(c.getByTestId('reject-btn-prop-1')).toBeEnabled()
      expect(c.queryByTestId('complete-btn-prop-1')).not.toBeInTheDocument()
      expect(c.queryByText(deAgent.approvals.humanOnlyNotice)).not.toBeInTheDocument()
    })

    it('shows only the manual notice, never approve, reject or mark done, for a decided HUMAN_ONLY proposal', () => {
      renderTab({ proposals: [proposal({ tier: 'HUMAN_ONLY', status: 'APPROVED' })] })
      showAll()

      const c = card('prop-1')
      expect(c.queryByTestId('complete-btn-prop-1')).not.toBeInTheDocument()
      expect(c.getByText(deAgent.approvals.humanOnlyNotice)).toBeInTheDocument()
      expect(c.queryByTestId('approve-btn-prop-1')).not.toBeInTheDocument()
      expect(c.queryByTestId('reject-btn-prop-1')).not.toBeInTheDocument()
    })

    it('marks a manual-only proposal as done, with a link to its record and no approve button', async () => {
      const mutateComplete = vi.fn().mockResolvedValue({})
      vi.mocked(useCompleteAgentProposal).mockReturnValue({
        mutateAsync: mutateComplete,
        isPending: false,
      } as unknown as ReturnType<typeof useCompleteAgentProposal>)
      renderTab({
        proposals: [proposal({ tier: 'HUMAN_ONLY', subject_context: { customer: { id: 'cu-1', label: 'Moser Karl' } } })],
      })

      const c = card('prop-1')
      const link = c.getByTestId('manual-target-prop-1')
      expect(link).toHaveAttribute('href', '/customers/cu-1')
      expect(link).toHaveTextContent(deAgent.approvals.manualTarget.customer)
      expect(c.queryByTestId('approve-btn-prop-1')).not.toBeInTheDocument()
      fireEvent.click(c.getByTestId('complete-btn-prop-1'))

      await waitFor(() => expect(mutateComplete).toHaveBeenCalledWith('prop-1'))
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deAgent.approvals.completeSuccess))
    })

    it('shows an error toast when marking as done is refused', async () => {
      vi.mocked(useCompleteAgentProposal).mockReturnValue({
        mutateAsync: vi.fn().mockRejectedValue(new Error('nope')),
        isPending: false,
      } as unknown as ReturnType<typeof useCompleteAgentProposal>)
      renderTab({ proposals: [proposal({ tier: 'HUMAN_ONLY' })] })

      fireEvent.click(card('prop-1').getByTestId('complete-btn-prop-1'))

      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows an accepted mechanic finding as "Übernommen", every other done proposal as "Ausgeführt" (AUT-4825)', () => {
      const payload_json = { workshop_order_id: 'order-1', finding: { text: 'Bremsschlauch porös' } }
      const finding = { action_type: 'workshop_order.mechanic_finding', payload_json }
      setupHooks({
        proposals: [
          proposal({ id: 'finding-done', status: 'EXECUTED', ...finding }),
          proposal({ id: 'finding-failed', status: 'FAILED', ...finding }),
          proposal({ id: 'discount-done', status: 'EXECUTED' }),
        ],
      })
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <ApprovalsTab />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      showAll()

      expect(card('finding-done').getByText(deAgent.approvals.finding.accepted)).toBeInTheDocument()
      expect(card('finding-done').queryByText(formatStatusLabel('EXECUTED'))).not.toBeInTheDocument()
      expect(card('finding-failed').getByText(formatStatusLabel('FAILED'))).toBeInTheDocument()
      expect(card('discount-done').getByText(formatStatusLabel('EXECUTED'))).toBeInTheDocument()
    })

    it('names who did a manual-only proposal and when in the history', () => {
      renderTab({
        proposals: [
          proposal({
            tier: 'HUMAN_ONLY',
            status: 'EXECUTED',
            decided_by: 'u-1',
            decided_by_name: 'Sam Supervisor',
            decided_at: '2026-10-05T09:30:00.000Z',
          }),
        ],
      })
      showAll()

      expect(card('prop-1').getByTestId('completed-by-prop-1')).toHaveTextContent(
        `Manuell erledigt von Sam Supervisor am ${formatDateTime('2026-10-05T09:30:00.000Z')}`,
      )
      expect(card('prop-1').queryByTestId('decided-by-prop-1')).not.toBeInTheDocument()
      // Done work must not still ask to be done.
      expect(card('prop-1').queryByText(deAgent.approvals.humanOnlyNotice)).not.toBeInTheDocument()
    })

    it('shows no actions for a decided PROPOSE proposal', () => {
      renderTab({ proposals: [proposal({ status: 'REJECTED' })] })
      showAll()

      const c = card('prop-1')
      expect(c.queryByTestId('approve-btn-prop-1')).not.toBeInTheDocument()
      expect(c.queryByTestId('reject-btn-prop-1')).not.toBeInTheDocument()
      expect(c.queryByTestId('complete-btn-prop-1')).not.toBeInTheDocument()
      expect(c.queryByText(deAgent.approvals.humanOnlyNotice)).not.toBeInTheDocument()
    })

    it('disables both buttons and shows the approving label only on the card being approved', () => {
      renderTab(
        {
          proposals: [
            proposal({ id: 'prop-1' }),
            proposal({ id: 'prop-2' }),
            proposal({ id: 'prop-3', tier: 'HUMAN_ONLY' }),
          ],
          approve: { isPending: true, variables: 'prop-1' },
        },
      )

      expect(screen.getByTestId('approve-btn-prop-1')).toBeDisabled()
      expect(screen.getByTestId('approve-btn-prop-1')).toHaveTextContent(deAgent.approvals.approving)
      expect(screen.getByTestId('reject-btn-prop-1')).toBeDisabled()
      expect(screen.getByTestId('approve-btn-prop-2')).toBeEnabled()
      expect(screen.getByTestId('approve-btn-prop-2')).toHaveTextContent(deAgent.approvals.approve)
      expect(screen.getByTestId('reject-btn-prop-2')).toBeEnabled()
      expect(screen.getByTestId('reject-btn-prop-3')).toBeEnabled()
    })

    it('shows the decider and the expiry date only for pending proposals with an expiry', () => {
      renderTab({
        proposals: [
          proposal({ id: 'pending-exp' }),
          proposal({ id: 'pending-none', expires_at: null }),
          proposal({
            id: 'decided',
            status: 'APPROVED',
            decided_by: 'user-9',
            decided_by_name: 'Sam Supervisor',
          }),
        ],
      })
      showAll()

      const expiry = new RegExp(deAgent.approvals.expiresAt)
      expect(card('pending-exp').getByText(expiry)).toHaveTextContent(
        `${deAgent.approvals.expiresAt}: ${formatDate('2026-10-11T12:00:00.000Z')}`,
      )
      expect(card('pending-none').queryByText(expiry)).not.toBeInTheDocument()
      expect(card('decided').queryByText(expiry)).not.toBeInTheDocument()
      expect(card('decided').getByTestId('decided-by-decided')).toHaveTextContent('Sam Supervisor')
      expect(card('pending-exp').queryByTestId('decided-by-pending-exp')).not.toBeInTheDocument()
    })
  })

  describe('target and amount', () => {
    it('shows the translated target type without any id fragment', () => {
      renderTab({
        proposals: [
          proposal({
            effective_summary: { target_type: 'Vehicle', target_id: '1234567890abcdef', amount_eur: 1 },
          }),
        ],
      })

      expect(card('prop-1').getByText(deAgent.changePreview.entities.Vehicle)).toBeInTheDocument()
      expect(card('prop-1').queryByText(/12345678/)).not.toBeInTheDocument()
    })

    it('falls back to the payload entity when there is no summary', () => {
      renderTab({
        proposals: [
          proposal({
            effective_summary: null,
            payload_json: { entity_type: 'Vehicle', entity_id: 'abcdefgh-ijkl' },
          }),
        ],
      })

      expect(card('prop-1').getByText(deAgent.changePreview.entities.Vehicle)).toBeInTheDocument()
    })

    it('shows the target type alone when no id is known and no target when the type is unknown', () => {
      renderTab({
        proposals: [
          proposal({
            id: 'type-only',
            effective_summary: null,
            payload_json: { entity_type: 'Vehicle' },
          }),
          proposal({
            id: 'no-target',
            effective_summary: null,
            payload_json: { entity_type: 42, entity_id: 'ignored' },
          }),
        ],
      })

      expect(card('type-only').getByText(deAgent.changePreview.entities.Vehicle)).toBeInTheDocument()
      expect(card('no-target').queryByText(new RegExp(`${deAgent.approvals.target}:`))).not.toBeInTheDocument()
    })

    it('shows the summary amount, else the payload amount in cents, else no amount', () => {
      renderTab({
        proposals: [
          proposal({ id: 'from-summary' }),
          proposal({
            id: 'from-payload',
            effective_summary: null,
            payload_json: { amount_cents: 12345 },
          }),
          proposal({
            id: 'zero',
            effective_summary: { amount_eur: 0 },
          }),
          proposal({
            id: 'none',
            effective_summary: null,
            payload_json: { amount_cents: '500' },
          }),
        ],
      })

      expect(card('from-summary').getByTestId('proposal-amount-from-summary')).toHaveTextContent(
        formattedCurrencyLabelPattern(150, deAgent.approvals.taxBasisNotSet),
      )
      expect(card('from-payload').getByTestId('proposal-amount-from-payload')).toHaveTextContent(
        formattedCurrencyLabelPattern(123.45, deAgent.approvals.taxBasisNotSet),
      )
      expect(card('zero').getByTestId('proposal-amount-zero')).toHaveTextContent(
        formattedCurrencyLabelPattern(0, deAgent.approvals.taxBasisNotSet),
      )
      expect(card('none').queryByTestId('proposal-amount-none')).not.toBeInTheDocument()
    })
  })

  describe('plain-language title', () => {
    it('names the order in the title of a line proposal', () => {
      renderTab({ proposals: [lineProposal(
        { description: 'Wiper' },
        {
          action_type: 'workshop_order.add_line',
          workshop_order_summary: { id: 'order-1', order_number: 'WO-2026-0001', customer_name: null, vehicle_registration: null, vehicle_description: null, site_name: 'Wien', in_active_site: true },
        },
      )] })
      const title = screen.getByTestId('proposal-title-line-prop')
      expect(title).toHaveTextContent('Position zu WO-2026-0001 hinzufügen')
      expect(title).not.toHaveTextContent('workshop_order')
    })

    it('falls back to the generic title for an unknown type and keeps the raw type in the details', () => {
      renderTab({ proposals: [proposal({ action_type: 'brand_new.thing' })] })
      const c = card('prop-1')
      expect(c.getByText(deAgent.actionTypes.generic)).toBeInTheDocument()
      expect(c.queryByText('brand_new.thing')).not.toBeInTheDocument()
      fireEvent.click(c.getByTestId('toggle-preview-prop-1'))
      expect(c.getByTestId('action-type-prop-1')).toHaveTextContent('brand_new.thing')
    })

    it('copies the proposal and trace id from the details', async () => {
      const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      onTestFinished(() => {
        if (original) Object.defineProperty(navigator, 'clipboard', original)
        else Reflect.deleteProperty(navigator, 'clipboard')
      })
      renderTab({ proposals: [proposal()] }, { onSelectTraceId: vi.fn() })
      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))
      fireEvent.click(screen.getByTestId('copy-proposal-id-prop-1'))
      fireEvent.click(screen.getByTestId('copy-trace-id-prop-1'))
      expect(writeText).toHaveBeenCalledWith('prop-1')
      expect(writeText).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111')
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deAgent.approvals.copied))
    })

    it('toasts an error when copying fails', async () => {
      const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
        configurable: true,
      })
      onTestFinished(() => {
        if (original) Object.defineProperty(navigator, 'clipboard', original)
        else Reflect.deleteProperty(navigator, 'clipboard')
      })
      renderTab({ proposals: [proposal()] })
      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))
      fireEvent.click(screen.getByTestId('copy-proposal-id-prop-1'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deAgent.approvals.copyFailed))
    })
  })

  describe('trace link', () => {
    it('calls onSelectTraceId with the trace id', () => {
      const onSelectTraceId = vi.fn()
      renderTab({ proposals: [proposal()] }, { onSelectTraceId })

      expect(screen.queryByTestId('trace-btn-prop-1')).not.toBeInTheDocument()
      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))
      const button = screen.getByTestId('trace-btn-prop-1')
      expect(button).toHaveTextContent('11111111-1111-1111-1111-111111111111')
      fireEvent.click(button)

      expect(onSelectTraceId).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111')
    })

    it('hides the trace button without a callback or without a trace id', () => {
      renderTab({ proposals: [proposal()] })
      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))
      expect(screen.queryByTestId('trace-btn-prop-1')).not.toBeInTheDocument()
      cleanup()

      renderTab({ proposals: [proposal({ trace_id: null })] }, { onSelectTraceId: vi.fn() })
      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))
      expect(screen.queryByTestId('trace-btn-prop-1')).not.toBeInTheDocument()
    })
  })

  describe('proposed workshop lines', () => {
    const cells = (id: string) =>
      within(screen.getByTestId(`proposed-lines-${id}`)).getAllByRole('cell')

    it.each(['workshop_order.add_line', 'workshop_order.propose_line'])(
      'shows the line table for %s',
      (actionType) => {
        renderTab({ proposals: [lineProposal({ description: 'Wiper' }, { action_type: actionType })] })

        expect(screen.getByTestId('proposed-lines-line-prop')).toBeInTheDocument()
        expect(screen.getByText(deAgent.approvals.proposedLines)).toBeInTheDocument()
      },
    )

    // Regression: the proposed line was a hand-built raw <table>.
    it('WHEN a proposed line renders THEN no raw table remains and its values are still shown', () => {
      renderTab({ proposals: [lineProposal({ description: 'Wiper' })] })

      const lines = screen.getByTestId('proposed-lines-line-prop')
      const region = within(lines).getByRole('region', { name: 'Scrollbare Tabelle' })
      expect(lines.querySelectorAll('table')).toHaveLength(1)
      expect(region.contains(lines.querySelector('table'))).toBe(true)
      expect(within(region).getAllByRole('columnheader')).toHaveLength(5)
      expect(within(region).getAllByRole('cell').length).toBeGreaterThanOrEqual(5)
    })

    it('reads the nested line_item with cents, quantity and the labor type', () => {
      renderTab({
        proposals: [
          lineProposal({
            line_item: {
              type: 'LABOR',
              description: 'Oil change',
              quantity: 3,
              unit_price_cents: 1250,
            },
          }),
        ],
      })

      const [name, type, quantity, unitPrice, amount] = cells('line-prop')
      expect(name).toHaveTextContent('Oil change')
      expect(type).toHaveTextContent(deAgent.approvals.lineTypeLabor)
      expect(quantity).toHaveTextContent(formatNumber(3))
      expect(unitPrice).toHaveTextContent(formattedCurrencyLabelPattern(12.5, deAgent.approvals.taxBasisNotSet))
      expect(amount).toHaveTextContent(formattedCurrencyLabelPattern(37.5, deAgent.approvals.taxBasisNotSet))
    })

    it('reads the flat payload with unitPrice and the fee type', () => {
      renderTab({
        proposals: [lineProposal({ description: 'Disposal', type: 'FEE', unitPrice: 8, quantity: 2 })],
      })

      const [name, type, quantity, unitPrice, amount] = cells('line-prop')
      expect(name).toHaveTextContent('Disposal')
      expect(type).toHaveTextContent(deAgent.approvals.lineTypeFee)
      expect(quantity).toHaveTextContent(formatNumber(2))
      expect(unitPrice).toHaveTextContent(formattedCurrencyPattern(8))
      expect(amount).toHaveTextContent(formattedCurrencyPattern(16))
    })

    it('defaults to quantity 1, the part type and the unnamed label', () => {
      renderTab({ proposals: [lineProposal({ unit_price: 10, type: 'OTHER', description: 5 })] })

      const [name, type, quantity, unitPrice, amount] = cells('line-prop')
      expect(name).toHaveTextContent(deAgent.approvals.unnamedLine)
      expect(type).toHaveTextContent(deAgent.approvals.lineTypePart)
      expect(quantity).toHaveTextContent(formatNumber(1))
      expect(unitPrice).toHaveTextContent(formattedCurrencyPattern(10))
      expect(amount).toHaveTextContent(formattedCurrencyPattern(10))
    })

    it('prefers unit_price_cents over unit_price and unitPrice', () => {
      renderTab({
        proposals: [lineProposal({ unit_price_cents: 500, unit_price: 99, unitPrice: 77, quantity: 1 })],
      })

      expect(cells('line-prop')[3]).toHaveTextContent(formattedCurrencyPattern(5))
    })

    it('prefers unit_price over unitPrice', () => {
      renderTab({ proposals: [lineProposal({ unit_price: 4, unitPrice: 77, quantity: 1 })] })

      expect(cells('line-prop')[3]).toHaveTextContent(formattedCurrencyPattern(4))
    })

    it('shows dashes for a quantity that is not a number', () => {
      renderTab({ proposals: [lineProposal({ description: 'Broken', quantity: 'abc', unit_price: 3 })] })

      const [, , quantity, unitPrice, amount] = cells('line-prop')
      expect(quantity).toHaveTextContent('—')
      expect(unitPrice).toHaveTextContent(formattedCurrencyPattern(3))
      expect(amount).toHaveTextContent('—')
      expect(amount).not.toHaveTextContent(deAgent.approvals.taxBasisNotSet)
    })

    it('shows no line table for other actions', () => {
      renderTab({ proposals: [proposal()] })

      expect(screen.queryByTestId('proposed-lines-prop-1')).not.toBeInTheDocument()
    })
  })

  describe('change preview', () => {
    const wouldChange = [
      { entity: 'SalesOrder', op: 'update', id: 'so-1' },
      { entity: 'Site', op: 'update', id: 'site-1' },
    ]

    it('shows no change preview block without would_change entries', () => {
      renderTab({ proposals: [proposal({ preview_json: { diff: 'x' } })] })

      expect(screen.queryByTestId('change-preview-prop-1')).not.toBeInTheDocument()
    })

    it('lists default changes on the card and all changes under details', () => {
      renderTab({ proposals: [proposal({ preview_json: { would_change: wouldChange } })] })

      const defaults = within(screen.getByTestId('change-preview-prop-1'))
      expect(defaults.getByText(deAgent.approvals.changePreview)).toBeInTheDocument()
      expect(
        defaults.getByText(
          formatDefaultSupervisionChangeLabel({ entity: 'SalesOrder', op: 'update', id: 'so-1' }),
        ),
      ).toBeInTheDocument()
      expect(defaults.getAllByRole('listitem')).toHaveLength(1)

      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))

      const details = within(screen.getByTestId('change-preview-details-prop-1'))
      expect(details.getByText(deAgent.approvals.allChangesPreview + ':')).toBeInTheDocument()
      expect(details.getAllByRole('listitem')).toHaveLength(2)
      expect(details.getByText(deAgent.approvals.workshopLocation)).toBeInTheDocument()
    })
  })

  describe('details panel', () => {
    it('toggles the label and keeps only one panel open at a time', () => {
      renderTab({ proposals: [proposal({ id: 'prop-1' }), proposal({ id: 'prop-2' })] })

      const first = screen.getByTestId('toggle-preview-prop-1')
      const second = screen.getByTestId('toggle-preview-prop-2')
      expect(first).toHaveTextContent(deAgent.approvals.showPreview)

      fireEvent.click(first)
      expect(first).toHaveTextContent(deAgent.approvals.hidePreview)
      expect(second).toHaveTextContent(deAgent.approvals.showPreview)
      expect(screen.getByTestId('preview-panel-prop-1')).toBeInTheDocument()

      fireEvent.click(second)
      expect(screen.queryByTestId('preview-panel-prop-1')).not.toBeInTheDocument()
      expect(screen.getByTestId('preview-panel-prop-2')).toBeInTheDocument()
      expect(first).toHaveTextContent(deAgent.approvals.showPreview)
    })

    it('always shows the payload and hides the optional sections when their data is absent', () => {
      const payload = { agent_id: 'sales-agent', amount_cents: 15000 }
      renderTab({ proposals: [proposal({ payload_json: payload })] })
      fireEvent.click(screen.getByTestId('toggle-preview-prop-1'))

      const panel = within(screen.getByTestId('preview-panel-prop-1'))
      expect(panel.getByText(deAgent.approvals.payloadJson + ':')).toBeInTheDocument()
      expect(panel.getByText(/"agent_id": "sales-agent"/)).toBeInTheDocument()
      expect(panel.queryByText(deAgent.approvals.previewDiff + ':')).not.toBeInTheDocument()
      expect(panel.queryByText(deAgent.approvals.decidedById + ':')).not.toBeInTheDocument()
      expect(panel.queryByText(deAgent.approvals.workshopOrderId + ':')).not.toBeInTheDocument()
      expect(panel.queryByText(deAgent.approvals.allChangesPreview + ':')).not.toBeInTheDocument()
    })

    it('shows the preview JSON, decider id and workshop order id when present', () => {
      renderTab({
        proposals: [
          lineProposal(
            { description: 'Wiper' },
            {
              preview_json: { diff: '- 1 EUR' },
              status: 'APPROVED',
              decided_by: 'user-9',
            },
          ),
        ],
      })
      showAll()
      fireEvent.click(screen.getByTestId('toggle-preview-line-prop'))

      const panel = within(screen.getByTestId('preview-panel-line-prop'))
      expect(panel.getByText(deAgent.approvals.decidedById + ':')).toBeInTheDocument()
      expect(panel.getByText('user-9')).toBeInTheDocument()
      expect(panel.getByText(deAgent.approvals.workshopOrderId + ':')).toBeInTheDocument()
      expect(panel.getByText('order-1')).toBeInTheDocument()
      expect(panel.getByText(deAgent.approvals.previewDiff + ':')).toBeInTheDocument()
      expect(panel.getByText(/"diff": "- 1 EUR"/)).toBeInTheDocument()
    })

    it('omits the workshop order id for line actions without a summary target', () => {
      renderTab({
        proposals: [lineProposal({ description: 'Wiper' }, { effective_summary: null })],
      })
      fireEvent.click(screen.getByTestId('toggle-preview-line-prop'))

      expect(
        within(screen.getByTestId('preview-panel-line-prop')).queryByText(
          deAgent.approvals.workshopOrderId + ':',
        ),
      ).not.toBeInTheDocument()
    })
  })

  describe('approve and reject handlers', () => {
    it('toasts the translated fallback instead of raw Error.message when approving fails', async () => {
      mutateApprove.mockRejectedValueOnce(new Error('Server says no'))
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('approve-btn-prop-1'))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deAgent.approvals.approveError))
      expect(toast.success).not.toHaveBeenCalled()
    })

    it.each([
      ['Workshop order is already invoiced', 'AGENT_PROPOSAL_ORDER_INVOICED'],
      ['Workshop order is cancelled', 'AGENT_PROPOSAL_ORDER_CANCELLED'],
      ['Completed stock-prep orders cannot be edited', 'AGENT_PROPOSAL_ORDER_LOCKED'],
    ] as const)('AUT-2323: single approve of "%s" toasts the localized reason', async (message, code) => {
      mutateApprove.mockRejectedValueOnce({ status: 400, data: { statusCode: 400, message } })
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('approve-btn-prop-1'))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deAgent.approvals.reasons[code]))
    })

    it('toasts the localized stale-target hint when approving hits a changed order (AUT-2220)', async () => {
      mutateApprove.mockRejectedValueOnce({
        status: 409,
        data: { statusCode: 409, message: 'Order changed since the proposal was made; please review' },
      })
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('approve-btn-prop-1'))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deAgent.approvals.reasons.AGENT_PROPOSAL_TARGET_CHANGED))
    })

    it('toasts the fallback text when approving fails with a non-Error', async () => {
      mutateApprove.mockRejectedValueOnce('boom')
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('approve-btn-prop-1'))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deAgent.approvals.approveError))
    })

    it('toasts success and closes the dialog after a rejection', async () => {
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))
      fireEvent.change(screen.getByLabelText(deAgent.rejectDialog.reasonLabel), {
        target: { value: '  too high  ' },
      })
      fireEvent.click(screen.getByTestId('confirm-reject-btn'))

      await waitFor(() =>
        expect(mutateReject).toHaveBeenCalledWith({ id: 'prop-1', reason: 'too high' }),
      )
      expect(toast.success).toHaveBeenCalledWith(deAgent.approvals.rejectSuccess)
      await waitFor(() =>
        expect(
          screen.queryByRole('heading', { name: deAgent.rejectDialog.title }),
        ).not.toBeInTheDocument(),
      )
    })

    it('sends an undefined reason for an empty rejection reason', async () => {
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))
      fireEvent.click(screen.getByTestId('confirm-reject-btn'))

      await waitFor(() =>
        expect(mutateReject).toHaveBeenCalledWith({ id: 'prop-1', reason: undefined }),
      )
    })

    it.each([
      ['an Error', new Error('Cannot reject'), deAgent.approvals.rejectError],
      ['a non-Error', 'boom', deAgent.approvals.rejectError],
    ])('toasts the error and keeps the dialog open when rejecting fails with %s', async (_label, error, message) => {
      mutateReject.mockRejectedValueOnce(error)
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))
      fireEvent.click(screen.getByTestId('confirm-reject-btn'))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getByRole('heading', { name: deAgent.rejectDialog.title })).toBeInTheDocument()
    })

    it('closes the dialog on cancel without rejecting', async () => {
      renderTab({ proposals: [proposal()] })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))
      fireEvent.click(screen.getByRole('button', { name: deAgent.rejectDialog.cancel }))

      await waitFor(() =>
        expect(
          screen.queryByRole('heading', { name: deAgent.rejectDialog.title }),
        ).not.toBeInTheDocument(),
      )
      expect(mutateReject).not.toHaveBeenCalled()
    })

    const reasonInput = () => screen.getByLabelText(deAgent.rejectDialog.reasonLabel)

    it.each([
      ['cancel', () => fireEvent.click(screen.getByRole('button', { name: deAgent.rejectDialog.cancel }))],
      ['Escape', () => fireEvent.keyDown(reasonInput(), { key: 'Escape' })],
      [
        'the close button',
        () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /schließen|close/i })),
      ],
    ])('starts with an empty reason after closing with %s, for the same and another proposal', (_label, close) => {
      renderTab({ proposals: [proposal(), proposal({ id: 'prop-2' })] })

      for (const next of ['prop-1', 'prop-2']) {
        fireEvent.click(screen.getByTestId('reject-btn-prop-1'))
        fireEvent.change(reasonInput(), { target: { value: 'Preis zu niedrig bei Vorschlag A' } })
        close()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

        fireEvent.click(screen.getByTestId(`reject-btn-${next}`))
        expect(reasonInput()).toHaveValue('')
        close()
      }
    })

    it('names title, order and amount of the proposal being rejected', () => {
      renderTab({
        proposals: [
          lineProposal(
            { line_item: { type: 'PART', description: 'Wischerblatt', quantity: 1, unit_price_cents: 990 } },
            {
              effective_summary: { target_type: 'WorkshopOrder', target_id: 'order-1', amount_eur: 9.9 },
              workshop_order_summary: { id: 'order-1', order_number: 'WO-2026-0052' },
            },
          ),
        ],
      })

      fireEvent.click(screen.getByTestId('reject-btn-line-prop'))

      const subject = screen.getByTestId('reject-proposal-subject')
      expect(subject).toHaveTextContent('Wischerblatt')
      expect(subject).toHaveTextContent('WO-2026-0052')
      expect(subject).toHaveTextContent(formattedCurrencyPattern(9.9))
      expect(screen.getByRole('dialog')).not.toHaveTextContent('Nutzlast')
    })

    const noContext = { customer: null, holder: null, vehicle: null, order: null, invoice: null, bay_name: null, customer_current: null }

    it.each([
      {
        type: 'an invoice draft',
        overrides: {
          action_type: 'invoice.create_draft_from_workshop_order',
          payload_json: { workshop_order_id: 'order-1' },
          effective_summary: null,
          subject_context: { ...noContext, order: { id: 'order-1', label: 'WO-2026-0101' } },
          preview_json: { preview: { totals: { gross: '200.52' } } },
        },
        record: 'WO-2026-0101',
        amount: 200.52,
      },
      {
        type: 'a customer refund',
        overrides: {
          action_type: 'payment.refund_customer',
          payload_json: { customer_id: 'cust-1', amount_cents: 4500 },
          effective_summary: null,
          subject_context: { ...noContext, customer: { id: 'cust-1', label: 'Erika Muster' } },
        },
        record: 'Erika Muster',
        amount: 45,
      },
    ])('names record and amount from the subject context for $type', ({ overrides, record, amount }) => {
      renderTab({ proposals: [proposal(overrides)] })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))

      const subject = screen.getByTestId('reject-proposal-subject')
      expect(subject).toHaveTextContent(record)
      expect(subject).toHaveTextContent(formattedCurrencyPattern(amount))
    })

    it('leaves out order and amount when the proposal has neither', () => {
      renderTab({ proposals: [proposal({ payload_json: {}, effective_summary: null })] })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))

      const subject = screen.getByTestId('reject-proposal-subject')
      expect(subject).not.toHaveTextContent(deAgent.approvals.orderNumber)
      expect(subject).not.toHaveTextContent(deAgent.approvals.amount)
    })

    it('shows the rejecting state and disables the dialog while a rejection is pending', () => {
      renderTab({ proposals: [proposal()], reject: { isPending: true } })

      fireEvent.click(screen.getByTestId('reject-btn-prop-1'))

      expect(screen.getByTestId('confirm-reject-btn')).toBeDisabled()
      expect(screen.getByTestId('confirm-reject-btn')).toHaveTextContent(deAgent.approvals.rejecting)
    })
  })
})

const ORDER = {
  id: 'order-1',
  order_number: 'WO-2026-0001',
  customer_name: 'Erika Muster',
  vehicle_registration: 'W-12345X',
  vehicle_description: 'VW Golf',
}
const orderLine = (id: string, amountEur: number, overrides: Overrides = {}) =>
  proposal({
    id,
    action_type: 'workshop_order.add_line',
    payload_json: { line_item: { description: id, type: 'PART', quantity: 1, unit_price_cents: amountEur * 100 } },
    effective_summary: { target_type: 'WorkshopOrder', target_id: 'order-1', amount_eur: amountEur },
    workshop_order_summary: ORDER,
    ...overrides,
  })
const batchRes = (id: string, status: 'applied' | 'failed', error?: string) => ({ id, status, error })

describe('ApprovalsTab bulk approval (AUT-1227)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    cleanup()
  })

  const two = () => [orderLine('line-labor', 193.5), orderLine('line-part', 89.9)]

  it('groups two open lines of one order with order, customer, vehicle and sum', () => {
    renderTab({ proposals: two() })

    const header = within(screen.getByTestId('proposal-group-header-order-1'))
    expect(header.getByText(/WO-2026-0001/)).toBeInTheDocument()
    expect(header.getByText(/Erika Muster/)).toBeInTheDocument()
    expect(header.getByText(/VW Golf/)).toBeInTheDocument()
    const group = within(screen.getByTestId('proposal-group-order-1'))
    expect(screen.getByTestId('proposal-group-total-order-1')).toHaveTextContent(
      formattedCurrencyPattern(283.4),
    )
    expect(group.getByTestId('proposal-card-line-labor')).toBeInTheDocument()
    expect(group.getByTestId('proposal-card-line-part')).toBeInTheDocument()
  })

  it('AUT-2223: shows order, customer and vehicle once in the group header and names each line in its title', () => {
    const linked = { ...ORDER, customer_id: 'cust-1', vehicle_id: 'veh-1' }
    renderTab({
      proposals: [
        orderLine('line-labor', 193.5, {
          workshop_order_summary: linked,
          payload_json: { line_item: { description: 'Bremsscheiben wechseln', type: 'LABOR', quantity: 1, unit_price_cents: 19350 } },
        }),
        orderLine('line-part', 179.8, {
          workshop_order_summary: linked,
          payload_json: { line_item: { description: 'Bremsscheiben vorne', type: 'PART', quantity: 1, unit_price_cents: 17980 } },
        }),
      ],
    })

    const group = within(screen.getByTestId('proposal-group-order-1'))
    expect(group.getAllByTestId('order-link-order-1')).toHaveLength(1)
    expect(group.getAllByTestId('customer-link-order-1')).toHaveLength(1)
    expect(group.getAllByTestId('vehicle-link-order-1')).toHaveLength(1)
    expect(within(screen.getByTestId('proposal-group-header-order-1')).getByTestId('order-link-order-1')).toBeInTheDocument()
    const laborTitle = screen.getByTestId('proposal-title-line-labor').textContent
    const partTitle = screen.getByTestId('proposal-title-line-part').textContent
    expect(laborTitle).toMatch(/^Arbeit: Bremsscheiben wechseln · /)
    expect(partTitle).toMatch(/^Teil: Bremsscheiben vorne · /)
    expect(laborTitle).not.toBe(partTitle)
  })

  it('AUT-2223: a single line outside a group keeps its order context and plain title', () => {
    renderTab({ proposals: [orderLine('line-labor', 10)] })
    expect(screen.getByTestId('proposal-title-line-labor')).toHaveTextContent('Position zu WO-2026-0001 hinzufügen')
    expect(screen.getByTestId('order-link-order-1')).toBeInTheDocument()
  })

  it('does not group in the all-status view or a single line', () => {
    renderTab({ proposals: [orderLine('line-labor', 10)] })
    expect(screen.queryByTestId('proposal-group-order-1')).not.toBeInTheDocument()
    cleanup()
    renderTab({ proposals: two() })
    showAll()
    expect(screen.queryByTestId('proposal-group-order-1')).not.toBeInTheDocument()
  })

  it('approves the whole group with one batch call', async () => {
    mutateBatch.mockResolvedValue([batchRes('line-labor', 'applied'), batchRes('line-part', 'applied')])
    renderTab({ proposals: two() })

    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    await waitFor(() => expect(mutateBatch).toHaveBeenCalledWith(['line-labor', 'line-part']))
    expect(mutateBatch).toHaveBeenCalledTimes(1)
    expect(mutateApprove).not.toHaveBeenCalled()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 genehmigt, 0 fehlgeschlagen'))
  })

  it('selects cards, shows the bar and approves only the selection', async () => {
    mutateBatch.mockResolvedValue([batchRes('line-part', 'applied')])
    renderTab({ proposals: [...two(), proposal({ id: 'other' })] })

    expect(screen.queryByTestId('batch-selection-bar')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('select-line-part'))
    expect(screen.getByTestId('batch-selection-bar')).toHaveTextContent('1 ausgewählt')

    fireEvent.click(screen.getByTestId('batch-approve-selected'))
    await waitFor(() => expect(mutateBatch).toHaveBeenCalledWith(['line-part']))
  })

  it('clears the selection from the bar', () => {
    renderTab({ proposals: two() })
    fireEvent.click(screen.getByTestId('select-line-part'))
    fireEvent.click(screen.getByTestId('batch-clear-selection'))
    expect(screen.queryByTestId('batch-selection-bar')).not.toBeInTheDocument()
  })

  it('never offers HUMAN_ONLY for selection and never sends it', async () => {
    mutateBatch.mockResolvedValue([batchRes('line-labor', 'applied'), batchRes('line-part', 'applied')])
    renderTab({
      proposals: [...two(), orderLine('line-human', 5, { tier: 'HUMAN_ONLY' })],
    })

    expect(screen.queryByTestId('select-line-human')).not.toBeInTheDocument()
    expect(screen.getByTestId('approve-group-order-1')).toHaveTextContent('(2)')
    fireEvent.click(screen.getByTestId('approve-group-order-1'))
    await waitFor(() => expect(mutateBatch).toHaveBeenCalledWith(['line-labor', 'line-part']))
  })

  it('reports a partial failure per card and keeps the failed card selected', async () => {
    mutateBatch.mockResolvedValue([
      batchRes('line-labor', 'applied'),
      batchRes('line-part', 'failed', 'Proposal is in status EXECUTED and cannot be approved'),
    ])
    renderTab({ proposals: two() })
    fireEvent.click(screen.getByTestId('select-line-labor'))
    fireEvent.click(screen.getByTestId('select-line-part'))
    fireEvent.click(screen.getByTestId('batch-approve-selected'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('1 genehmigt, 1 fehlgeschlagen'))
    expect(screen.getByTestId('batch-failure-line-part')).toHaveTextContent(deAgent.approvals.batch.reasonNotPending)
    expect(screen.getByTestId('batch-failure-line-part')).not.toHaveTextContent(/Proposal is in status/)
    expect(screen.queryByTestId('batch-failure-line-labor')).not.toBeInTheDocument()
    expect(screen.getByTestId('batch-selection-bar')).toHaveTextContent('1 ausgewählt')
  })

  it('keeps a failed card with its reason after the pending reload dropped it, until refreshed', async () => {
    mutateBatch.mockResolvedValue([
      batchRes('line-labor', 'applied'),
      batchRes('line-part', 'failed', 'Proposal is in status EXECUTED and cannot be approved'),
    ])
    const view = renderTab({ proposals: two() })
    fireEvent.click(screen.getByTestId('approve-group-order-1'))
    await screen.findByTestId('batch-failure-line-part')

    // The server set the failed proposal to FAILED, so the PENDING reload returns nothing.
    setupHooks({ proposals: [] })
    view.rerender(
      <MemoryRouter>
        <ApprovalsTab />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('proposal-card-line-part')).toBeInTheDocument()
    expect(screen.queryByTestId('proposal-card-line-labor')).not.toBeInTheDocument()
    expect(screen.queryByTestId('approve-btn-line-part')).not.toBeInTheDocument()
    expect(screen.queryByTestId('select-line-part')).not.toBeInTheDocument()
    expect(screen.getByTestId('batch-failure-line-part')).toHaveTextContent(deAgent.approvals.batch.reasonNotPending)

    fireEvent.click(screen.getByRole('button', { name: deAgent.common.refresh }))
    expect(screen.queryByTestId('proposal-card-line-part')).not.toBeInTheDocument()
    expect(screen.getByTestId('approvals-empty-state')).toBeInTheDocument()
  })

  it('shows the error toast and leaves the cards when the request fails (403/network)', async () => {
    mutateBatch.mockRejectedValue(new Error('Forbidden'))
    renderTab({ proposals: two() })

    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deAgent.approvals.batch.requestError))
    expect(screen.getByTestId('proposal-card-line-labor')).toBeInTheDocument()
    expect(screen.queryByTestId('batch-failure-line-labor')).not.toBeInTheDocument()
  })

  it('role matrix: SALES (service advisor) decides like an admin (AUT-2792)', () => {
    renderTab({ proposals: two(), role: 'SALES' })

    expect(screen.getByTestId('approve-group-order-1')).toBeEnabled()
    expect(screen.getByTestId('select-line-part')).toBeInTheDocument()
  })

  it('shows an action closed to the role with a reason, approve disabled and reject possible (AUT-2792)', () => {
    renderTab({
      proposals: [
        orderLine('line-a', 10, { approval_blocked_code: 'AGENT_PROPOSAL_ACTION_NOT_PERMITTED' }),
      ],
      role: 'SALES',
    })

    expect(screen.getByTestId('role-blocked-hint-line-a')).toHaveTextContent(deAgent.approvals.roleBlockedHint)
    expect(screen.getByTestId('approve-btn-line-a')).toBeDisabled()
    expect(screen.getByTestId('reject-btn-line-a')).toBeEnabled()
  })

  it.each(['TECH'] as const)('role matrix: %s sees groups but no bulk controls', (role) => {
    renderTab({ proposals: two(), role })

    expect(screen.getByTestId('proposal-group-order-1')).toBeInTheDocument()
    expect(screen.queryByTestId('approve-group-order-1')).not.toBeInTheDocument()
    expect(screen.queryByTestId('select-line-part')).not.toBeInTheDocument()
  })

  it('publishes the bulk actions for Cmd+K and runs the group child', async () => {
    mutateBatch.mockResolvedValue([batchRes('line-labor', 'applied'), batchRes('line-part', 'applied')])
    renderTab({ proposals: two() })

    const section = getSelectionPaletteSection()
    expect(section?.items.map((item) => item.id)).toEqual(['agentProposal.batchApprove'])
    const child = section?.items[0].children?.find((c) => c.id.endsWith('.order1'))
    expect(child).toMatchObject({ id: expect.stringMatching(/\.order1$/) })
    child!.onSelect()
    await waitFor(() => expect(mutateBatch).toHaveBeenCalledWith(['line-labor', 'line-part']))
  })

  it('shows the localized stale-target hint on the card (AUT-2220)', async () => {
    mutateBatch.mockResolvedValue([batchRes('line-part', 'failed', 'Order changed since the proposal was made; please review')])
    renderTab({ proposals: two() })
    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    const reason = await screen.findByTestId('batch-failure-line-part')
    expect(reason).toHaveTextContent(deAgent.approvals.reasons.AGENT_PROPOSAL_TARGET_CHANGED)
    expect(reason).not.toHaveTextContent('Order changed since')
  })

  it('shows localized copy, never the raw English server text', async () => {
    mutateBatch.mockResolvedValue([batchRes('line-part', 'failed', 'Apply failed')])
    renderTab({ proposals: two() })
    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    const reason = await screen.findByTestId('batch-failure-line-part')
    expect(reason).toHaveTextContent(deAgent.approvals.batch.unknownError)
    expect(reason).not.toHaveTextContent('Apply failed')
  })
})

describe('ApprovalsTab history filters (AUT-1246)', () => {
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

  it('writes search and status to the URL and queries the server with them', async () => {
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

  it('sends the period start with the query', () => {
    renderTabAt('/agent/supervision?view=all&period=30d')

    expect(screen.getByTestId('history-period-30d')).toHaveAttribute('data-state', 'on')
    expect(useAgentProposals).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 100, created_from: expect.any(String) }),
      true,
    )
  })

  it('does not rewrite the URL for a whitespace-only search', async () => {
    renderTabAt('/agent/supervision?view=all')

    fireEvent.change(screen.getByTestId('approvals-search-input'), { target: { value: '   ' } })
    await new Promise((resolve) => setTimeout(resolve, 450))

    expect(screen.getByTestId('location')).toHaveTextContent('?view=all')
    expect(screen.getByTestId('location')).not.toHaveTextContent('q=')
  })

  it('drops the filters when switching back to pending only', () => {
    renderTabAt('/agent/supervision?view=all&q=x&status=REJECTED')

    fireEvent.click(screen.getByTestId('filter-pending-btn'))

    expect(screen.getByTestId('location').textContent).toBe('')
    expect(screen.queryByTestId('approvals-history-filters')).not.toBeInTheDocument()
  })
})

describe('ApprovalsTab failure reasons and locked orders (AUT-2323)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    cleanup()
  })

  const locked = { ...ORDER, is_locked: true }

  it('shows the plain-language reason of an invoiced order after a bulk approval', async () => {
    mutateBatch.mockResolvedValue([
      { id: 'line-a', status: 'failed', error: 'Workshop order is already invoiced', error_code: 'AGENT_PROPOSAL_ORDER_INVOICED' },
    ])
    renderTab({ proposals: [orderLine('line-a', 10), orderLine('line-b', 20)] })
    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    const reason = await screen.findByTestId('batch-failure-line-a')
    expect(reason).toHaveTextContent(deAgent.approvals.reasons.AGENT_PROPOSAL_ORDER_INVOICED)
    expect(reason).not.toHaveTextContent(deAgent.approvals.batch.unknownError)
  })

  it('names the reason of a bulk failure for a manual-only proposal', async () => {
    mutateBatch.mockResolvedValue([
      { id: 'line-a', status: 'failed', error: 'Refused', error_code: 'AGENT_PROPOSAL_MANUAL_ONLY' },
    ])
    renderTab({ proposals: [orderLine('line-a', 10), orderLine('line-b', 20)] })
    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    expect(await screen.findByTestId('batch-failure-line-a')).toHaveTextContent(deAgent.approvals.batch.reasonHumanOnly)
  })

  it.each([
    [{ status: 'EXECUTED' as const, decided_by_name: 'Erika Muster' }, 'Bereits genehmigt von Erika Muster'],
    [undefined, deAgent.approvals.batch.reasonNotPending],
  ])('names who was faster instead of marking an already decided proposal as failed (%o)', async (settled, message) => {
    vi.mocked(fetchAgentProposalsList).mockResolvedValue({
      data: settled ? [orderLine('line-a', 10, settled)] : [],
    } as unknown as Awaited<ReturnType<typeof fetchAgentProposalsList>>)
    // Like the server: the decided proposal is gone from the pending list once the batch has answered.
    mutateBatch.mockImplementation(async () => {
      vi.mocked(useAgentProposalsByIds).mockReturnValue({
        data: { data: [orderLine('line-b', 20)] },
        isLoading: false,
        isError: false,
        refetch: refetchProposals,
      } as unknown as ReturnType<typeof useAgentProposalsByIds>)
      return [{ id: 'line-a', status: 'failed', error: 'Refused', error_code: 'AGENT_PROPOSAL_ALREADY_DECIDED' }]
    })
    renderTab({ proposals: [orderLine('line-a', 10), orderLine('line-b', 20)] })
    fireEvent.click(screen.getByTestId('approve-group-order-1'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.queryByText(formatStatusLabel('FAILED'))).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('proposal-title-line-a')).not.toBeInTheDocument())
    expect(screen.queryByTestId('batch-failure-line-a')).not.toBeInTheDocument()
    expect(screen.queryByText(formatStatusLabel('FAILED'))).not.toBeInTheDocument()
  })

  it('keeps the reason of a failed proposal visible after a reload under "all statuses"', () => {
    renderTab({
      proposals: [
        orderLine('line-a', 10, {
          status: 'FAILED',
          reason: 'Workshop order is already invoiced',
          reason_code: 'AGENT_PROPOSAL_ORDER_INVOICED',
        }),
      ],
    })
    showAll()

    expect(screen.getByTestId('proposal-reason-line-a')).toHaveTextContent(
      deAgent.approvals.reasons.AGENT_PROPOSAL_ORDER_INVOICED,
    )
  })

  it('keeps the stored conflict on a pending proposal after a reload', () => {
    renderTab({
      proposals: [
        orderLine('line-a', 10, {
          reason: 'Order changed since the proposal was made; please review',
          reason_code: 'AGENT_PROPOSAL_TARGET_CHANGED',
        }),
      ],
    })

    expect(screen.getByTestId('proposal-reason-line-a')).toHaveTextContent(
      deAgent.approvals.reasons.AGENT_PROPOSAL_TARGET_CHANGED,
    )
  })

  it('marks proposals of a locked order, keeps them out of the selection and leaves rejecting possible', () => {
    renderTab({
      proposals: [
        orderLine('line-a', 10, { workshop_order_summary: locked }),
        orderLine('line-b', 20, { workshop_order_summary: locked }),
      ],
    })

    expect(screen.getByTestId('locked-hint-line-a')).toHaveTextContent(deAgent.approvals.lockedHint)
    expect(screen.queryByTestId('select-line-a')).not.toBeInTheDocument()
    expect(screen.queryByTestId('approve-group-order-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('approve-btn-line-a')).toBeDisabled()
    expect(screen.getByTestId('reject-btn-line-a')).toBeEnabled()
  })
})

describe('ApprovalsTab expiry (AUT-2799)', () => {
  const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 60 * 60 * 1000).toISOString()
  const expired = (over: Overrides = {}) =>
    proposal({ id: 'old-prop', status: 'EXPIRED', expires_at: hoursFromNow(-48), ...over })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows when an expired proposal lapsed and submits it again', async () => {
    mutateResubmit.mockResolvedValue({})
    renderTab({ proposals: [expired()], triageItems: [] })
    fireEvent.click(screen.getByTestId('filter-all-btn'))

    expect(screen.getByTestId('expired-at-old-prop').textContent).toContain('Abgelaufen am')
    fireEvent.click(screen.getByTestId('resubmit-btn-old-prop'))

    await waitFor(() => expect(mutateResubmit).toHaveBeenCalledWith('old-prop'))
  })

  it('says why a locked order cannot be submitted again', () => {
    renderTab({
      proposals: [expired({ workshop_order_summary: { id: 'order-1', in_active_site: true, is_locked: true } })],
      triageItems: [],
    })
    fireEvent.click(screen.getByTestId('filter-all-btn'))

    expect((screen.getByTestId('resubmit-btn-old-prop') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Auftrag nicht mehr änderbar')
  })

  it.each([
    ['PENDING', true],
    ['REJECTED', false],
  ] as const)('says that a resubmitted proposal is handled (successor %s)', (status, linked) => {
    renderTab({
      proposals: [expired({ resubmitted_as: { id: 'new-prop', status, created_at: hoursFromNow(-1) } })],
      triageItems: [],
    })
    fireEvent.click(screen.getByTestId('filter-all-btn'))
    expect(screen.queryByTestId('resubmit-btn-old-prop')).toBeNull()
    const state = screen.getByTestId('resubmitted-old-prop')
    expect(state.textContent).toContain('Bereits erneut vorgelegt')
    expect(Boolean(state.querySelector('a[href="/agent/supervision"]'))).toBe(linked)
  })

  it('offers nothing on an expired HUMAN_ONLY proposal', () => {
    renderTab({ proposals: [expired({ tier: 'HUMAN_ONLY' })], triageItems: [] })
    fireEvent.click(screen.getByTestId('filter-all-btn'))

    expect(screen.queryByTestId('resubmit-btn-old-prop')).toBeNull()
  })

  it('marks an open proposal with under 24 hours and lists it first', () => {
    renderTab({
      proposals: [
        proposal({ id: 'later-prop', expires_at: hoursFromNow(72) }),
        proposal({ id: 'soon-prop', expires_at: hoursFromNow(2) }),
      ],
    })

    expect(screen.getByTestId('expiring-soon-soon-prop').textContent).toMatch(/Läuft (heute|morgen) ab/)
    expect(screen.queryByTestId('expiring-soon-later-prop')).toBeNull()
    const cards = screen.getAllByTestId(/^proposal-card-/).map((card) => card.getAttribute('data-testid'))
    expect(cards).toEqual(['proposal-card-soon-prop', 'proposal-card-later-prop'])
  })
})

describe('ApprovalsTab history paging (AUT-2800)', () => {
  const fetchNextPage = vi.fn()
  const page = (extra: Overrides) => {
    setupHooks()
    vi.mocked(useAgentProposals).mockReturnValue({
      data: { data: [proposal({ id: 'p-1', status: 'REJECTED' })], total: 147 },
      isLoading: false,
      isError: false,
      isFetchNextPageError: false,
      isFetchingNextPage: false,
      hasNextPage: true,
      fetchNextPage,
      refetch: refetchProposals,
      ...extra,
    } as unknown as ReturnType<typeof useAgentProposals>)
    render(
      <MemoryRouter initialEntries={['/agent/supervision?view=all']}>
        <ApprovalsTab />
      </MemoryRouter>,
    )
  }
  const count = (loaded: string, total: string) =>
    deAgent.approvals.history.count.replace('{{loaded}}', loaded).replace('{{total}}', total)

  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    cleanup()
  })

  it('shows loaded of total and loads the older page on click', () => {
    page({})
    expect(screen.getByTestId('history-count')).toHaveTextContent(count('1', '147'))
    fireEvent.click(screen.getByTestId('history-load-more-btn'))
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('shows only the loaded number when the total is unknown', () => {
    page({ data: { data: [proposal({ id: 'p-1' })], total: null }, hasNextPage: false })
    expect(screen.getByTestId('history-count')).toHaveTextContent(
      deAgent.approvals.history.countLoaded.replace('{{loaded}}', '1'),
    )
    expect(screen.queryByTestId('history-load-more-btn')).not.toBeInTheDocument()
  })

  it('keeps the list and offers a retry when loading more fails', () => {
    page({ isFetchNextPageError: true })
    expect(screen.getByTestId('proposal-card-p-1')).toBeInTheDocument()
    expect(screen.queryByTestId('approvals-error-state')).not.toBeInTheDocument()
    expect(screen.getByTestId('history-load-more-error')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('history-load-more-btn'))
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('shows neither count nor button for an empty history', () => {
    page({ data: { data: [], total: 0 }, hasNextPage: false })
    expect(screen.queryByTestId('history-count')).not.toBeInTheDocument()
    expect(screen.queryByTestId('history-load-more-btn')).not.toBeInTheDocument()
    expect(screen.getByTestId('approvals-empty-state')).toBeInTheDocument()
  })
})

describe('ApprovalsTab proposals with a warning (AUT-2806)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateApprove.mockResolvedValue({})
  })
  afterEach(() => {
    cleanup()
  })

  const lowerMileage = () =>
    proposal({
      id: 'warned',
      action_type: 'vehicle.update',
      payload_json: { changes: { mileage_km: 55 } },
      preview_json: {
        preview: {
          diff: [{ field: 'mileage_km', before: '35120', after: '55', warning: 'Mileage decreased compared to current recorded value' }],
          warnings: ['Mileage decreased compared to current recorded value'],
        },
      },
    })

  it('shows the warning box above the buttons and formats the mileage', () => {
    renderTab({ proposals: [lowerMileage()] })

    const box = screen.getByTestId('proposal-warnings-warned')
    expect(box).toHaveTextContent('35.120 km → 55 km: Kilometerstand ist niedriger')
    expect(box.compareDocumentPosition(screen.getByTestId('approve-btn-warned')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('subject-change-mileage_km-warned')).toHaveTextContent('35.120 km → 55 km')
    expect(screen.getByTestId('approve-btn-warned')).toHaveTextContent('Trotzdem übernehmen')
  })

  it('asks before approving and approves only after the confirmation', async () => {
    renderTab({ proposals: [lowerMileage()] })

    fireEvent.click(screen.getByTestId('approve-btn-warned'))
    expect(screen.getByTestId('confirm-warning-dialog')).toHaveTextContent('35.120 km → 55 km')
    expect(mutateApprove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Abbrechen'))
    expect(screen.queryByTestId('confirm-warning-dialog')).not.toBeInTheDocument()
    expect(mutateApprove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('approve-btn-warned'))
    fireEvent.click(screen.getByTestId('confirm-warning-btn'))
    await waitFor(() => expect(mutateApprove).toHaveBeenCalledWith('warned'))
  })

  it('approves a proposal without a warning directly', async () => {
    renderTab({ proposals: [proposal({ id: 'clean' })] })

    expect(screen.queryByTestId('proposal-warnings-clean')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('approve-btn-clean'))
    expect(screen.queryByTestId('confirm-warning-dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(mutateApprove).toHaveBeenCalledWith('clean'))
  })

  it('skips the warned proposal in a bulk approval and names it', async () => {
    mutateBatch.mockResolvedValue([{ id: 'clean', status: 'applied' }])
    renderTab({ proposals: [lowerMileage(), proposal({ id: 'clean' })] })

    fireEvent.click(screen.getByTestId('select-warned'))
    fireEvent.click(screen.getByTestId('select-clean'))
    fireEvent.click(screen.getByTestId('batch-approve-selected'))

    await waitFor(() => expect(mutateBatch).toHaveBeenCalledWith(['clean']))
    expect(screen.getByTestId('batch-skipped-notice')).toHaveTextContent('Fahrzeug')
    expect(screen.queryByTestId('batch-selection-bar')).not.toBeInTheDocument()
  })

  it('sends no request when only warned proposals are selected', () => {
    renderTab({ proposals: [lowerMileage()] })

    fireEvent.click(screen.getByTestId('select-warned'))
    fireEvent.click(screen.getByTestId('batch-approve-selected'))

    expect(mutateBatch).not.toHaveBeenCalled()
    expect(screen.getByTestId('batch-skipped-notice')).toHaveTextContent('Mit Warnung übersprungen')
  })
})
