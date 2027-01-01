import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'

import * as cursorListApi from '@/api/cursor-list'
import * as estimateApi from '@/api/workshop-estimates'
import type { WorkshopEstimateListRow } from '@/api/workshop-estimates'
import { mockListLayout } from '@/components/data-table/data-table-infinite-test-utils'
import { toEstimateListRow } from '@/features/actions/estimate-row-actions'
import { deVehicles } from '@/test/de-vehicles'
import { deWorkshop } from '@/test/de-workshop'
import deCommon from '../../../../../locales/de/common.json'
import WorkshopEstimateList from './WorkshopEstimateList'

const text = deWorkshop.estimateList

const authState = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

const blockCalls = vi.hoisted(() => vi.fn().mockResolvedValue({}))

vi.mock('@/features/dashboard-widgets/AddToDashboardButton', () => ({ AddToDashboardButton: () => null }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(authState.role),
}))
vi.mock('@/api/cursor-list', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/cursor-list')>()
  return { ...actual, useCursorList: vi.fn() }
})
vi.mock('@/api/workshop-estimates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop-estimates')>()
  return { ...actual, useWorkshopEstimateList: vi.fn() }
})
vi.mock('@/api/follow-up', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/follow-up')>()),
  useFollowUpHistory: () => ({
    data: { data: [] },
    isLoading: false,
    isError: false,
  }),
  useRecordFollowUp: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useBlockEstimateCalls: () => ({ mutateAsync: blockCalls, isPending: false }),
}))
vi.mock('@/api/customers', () => ({
  useCustomers: () => ({ data: { data: [] }, isLoading: false }),
  useCustomer: () => ({ data: undefined }),
}))
vi.mock('@/api/vehicle-lookup', () => ({ useCustomerVehicles: () => ({ vehicles: [], isError: false }) }))

function row(overrides: Partial<WorkshopEstimateListRow>): WorkshopEstimateListRow {
  return {
    version_id: 'ver-1',
    estimate_number: 'KV-2026-0001',
    version: 2,
    status: 'SENT',
    order_id: 'order-1',
    order_number: 'WO-2026-0007',
    customer_id: 'cust-1',
    customer_name: 'Muster GmbH',
    vehicle_plate: 'W-123AB',
    created_at: '2026-09-30T08:00:00.000Z',
    sent_at: '2026-10-01T08:00:00.000Z',
    valid_until: '2026-10-15T08:00:00.000Z',
    decided_at: null,
    total_gross: '1234.50',
    current_total_gross: null,
    deviation_pct: null,
    deviates: false,
    changed_since_send: false,
    draft_preview_total_gross: null,
    draft_line_count: null,
    customer_phone: null,
    phone_contact: 'UNKNOWN',
    phone_consent_allowed: false,
    requested_by_customer: true,
    follow_up_call_block_reason: null,
    follow_up: null,
    customer_questions: [],
    ...overrides,
  }
}

const fetchNextPage = vi.fn()

function mockList(rows: WorkshopEstimateListRow[], overrides: Record<string, unknown> = {}) {
  vi.mocked(cursorListApi.useCursorList).mockReturnValue({
    rows: rows.map(toEstimateListRow),
    dataUpdatedAt: 0,
    tableProps: {
      isLoading: false,
      isFetching: false,
      isPlaceholderData: false,
      isError: false,
      onRetry: vi.fn(),
      fetchErrorMessage: undefined,
      hasUsableData: rows.length > 0,
      scopeOffsetLatch: false,
      infinite: {
        queryKey: ['workshop', 'estimates', 'list', 'cursor'],
        hasNextPage: Boolean(overrides.hasNextPage),
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        fetchNextPage,
        totalCount: { count: rows.length, isCapped: false },
        isCountError: false,
        retryCount: vi.fn(),
      },
    },
  } as unknown as ReturnType<typeof cursorListApi.useCursorList>)

  vi.mocked(estimateApi.useWorkshopEstimateList).mockReturnValue({
    data: {
      pages: [{ data: rows, meta: { page_size: 25, next_cursor: null } }],
    },
    isLoading: false,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage,
    ...overrides,
  } as unknown as ReturnType<typeof estimateApi.useWorkshopEstimateList>)
}

/** The "Kunde" cells of the table; jsdom ignores the CSS that hides the list-only phone column. */
function customerCells() {
  return [...document.querySelectorAll<HTMLElement>('td[data-column-id="customer_name"]')]
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.hash}`}</div>
}

function renderList(path = '/workshop/estimates') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <LocationProbe />
        <Routes>
          <Route path="/workshop/estimates" element={<WorkshopEstimateList />} />
          <Route path="/workshop/orders/:id" element={<h1>Work order</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('WorkshopEstimateList', () => {
  let restoreLayout: () => void

  beforeEach(() => {
    vi.clearAllMocks()
    restoreLayout = mockListLayout()
    authState.role = 'SALES'
  })
  afterEach(() => {
    restoreLayout()
    cleanup()
  })

  it('opens on all statuses and omits the repeated row status badge once one status is chosen', () => {
    mockList([row({})])
    renderList('/workshop/estimates?status=SENT')

    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        params: expect.objectContaining({
          status: 'SENT',
          pagination: 'cursor',
        }),
      }),
    )
    expect(screen.getByText('KV-2026-0001')).toBeInTheDocument()
    expect(screen.getByText('WO-2026-0007')).toBeInTheDocument()
    expect(screen.getByText('Muster GmbH')).toBeInTheDocument()
    expect(screen.getByText('W-123AB')).toBeInTheDocument()
    expect(screen.getAllByText('Gesendet')).toHaveLength(1) // only the filter chip, not repeated per row
  })

  it('shows row status badges when unfiltered (ALL) so mixed statuses remain distinguishable', () => {
    mockList([
      row({
        version_id: 'ver-1',
        estimate_number: 'KV-2026-0001',
        status: 'SENT',
      }),
      row({
        version_id: 'ver-2',
        estimate_number: 'KV-2026-0002',
        status: 'APPROVED',
      }),
    ])
    renderList('/workshop/estimates?status=ALL')

    expect(screen.getAllByText('Gesendet')).toHaveLength(2) // filter chip + row badge
    expect(screen.getAllByText('Beauftragt')).toHaveLength(2) // filter chip + row badge
  })

  it('opens the work order at the estimate version when a row is clicked', () => {
    mockList([row({})])
    renderList()

    fireEvent.click(screen.getByText('W-123AB'))

    expect(screen.getByRole('heading', { name: 'Work order' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/order-1#estimate-version-2')
  })

  it('offers the open action with its registry id in the row menu', () => {
    mockList([row({})])
    renderList()

    fireEvent.contextMenu(screen.getByText('W-123AB'))

    expect(document.querySelector('[data-action-id="estimate.open"]')).not.toBeNull()
  })

  it('offers no open action to a role that cannot manage estimates', () => {
    authState.role = 'TECH'
    mockList([row({})])
    renderList()

    fireEvent.contextMenu(screen.getByText('W-123AB'))

    expect(document.querySelector('[data-action-id="estimate.open"]')).toBeNull()
  })

  it('offers copy on every row and discard only on a draft (AUT-3893)', () => {
    mockList([row({})])
    renderList()
    fireEvent.contextMenu(screen.getByText('W-123AB'))

    expect(document.querySelector('[data-action-id="estimate.copy"]')).not.toBeNull()
    const discard = document.querySelector('[data-action-id="estimate.discard"]')
    expect(discard === null || discard.hasAttribute('data-disabled')).toBe(true)
    cleanup()

    mockList([row({ status: 'DRAFT', sent_at: null })])
    renderList()
    fireEvent.contextMenu(screen.getByText('W-123AB'))
    fireEvent.click(document.querySelector('[data-action-id="estimate.discard"]')!)

    expect(screen.getByRole('heading', { name: 'KV-2026-0001 verwerfen?' })).toBeInTheDocument()
  })

  it('opens the discard dialog from the command palette link (AUT-3893)', async () => {
    mockList([row({ status: 'DRAFT' })])
    renderList('/workshop/estimates?action=estimate.discard&version=ver-1&number=KV-2026-0001')

    expect(await screen.findByRole('heading', { name: 'KV-2026-0001 verwerfen?' })).toBeInTheDocument()
  })

  it('offers neither copy nor discard to a role without estimate rights (AUT-3893)', () => {
    authState.role = 'TECH'
    mockList([row({ status: 'DRAFT' })])
    renderList()
    fireEvent.contextMenu(screen.getByText('W-123AB'))

    expect(document.querySelector('[data-action-id="estimate.copy"]')).toBeNull()
    expect(document.querySelector('[data-action-id="estimate.discard"]')).toBeNull()
  })

  it('sends the chosen status, and SUPERSEDED once older versions are shown', () => {
    mockList([row({})])
    renderList()

    fireEvent.click(screen.getByTestId('estimate-status-chip-APPROVED'))
    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          status: 'APPROVED',
          pagination: 'cursor',
        }),
      }),
    )

    fireEvent.click(screen.getByTestId('estimate-filters-toggle'))
    fireEvent.click(screen.getByRole('checkbox', { name: text.filters.showOlder }))
    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          status: 'SUPERSEDED',
          pagination: 'cursor',
        }),
      }),
    )
    expect(screen.getByTestId('estimate-status-chip-ALL')).toBeDisabled()
  })

  it('shows the current total, the deviation and the badge of an approved estimate over the threshold', () => {
    mockList([
      row({
        status: 'APPROVED',
        total_gross: '331.20',
        current_total_gross: '456.00',
        deviation_pct: '37.7',
        deviates: true,
      }),
    ])
    renderList('/workshop/estimates?status=APPROVED')

    const cell = screen.getByTestId('estimate-deviation-cell')
    expect(cell).toHaveTextContent('456,00')
    expect(cell).toHaveTextContent('+37,7 %')
    expect(within(cell).getByText(text.filters.deviating)).toBeInTheDocument()
  })

  it('shows the deviation without the badge once the customer was informed, and a dash for other estimates', () => {
    mockList([
      row({ version_id: 'ver-1', status: 'APPROVED', current_total_gross: '456.00', deviation_pct: '37.7' }),
      row({ version_id: 'ver-2', estimate_number: 'KV-2026-0002' }),
    ])
    renderList('/workshop/estimates?status=ALL')

    const cells = screen.getAllByTestId('estimate-deviation-cell')
    expect(cells).toHaveLength(1)
    expect(within(cells[0]!).queryByText(text.filters.deviating)).toBeNull()
  })

  it('marks a sent estimate with a changed order in the phone list, and no other one (AUT-3878)', () => {
    const originalWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
    try {
      mockList([
        row({ version_id: 'ver-1', changed_since_send: true }),
        row({ version_id: 'ver-2', estimate_number: 'KV-2026-0002' }),
      ])
      renderList('/workshop/estimates?status=SENT')

      expect(screen.queryByRole('table')).toBeNull()
      expect(screen.getAllByText(text.changedSinceSend)).toHaveLength(1)
      expect(screen.getAllByText(text.columns.deviation)).toHaveLength(1)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
    }
  })

  describe('draft rows (AUT-1933)', () => {
    it('WHEN a draft has lines THEN Brutto is the italic preview and "Gesendet am" shows the creation date', () => {
      mockList([
        row({
          status: 'DRAFT',
          sent_at: null,
          valid_until: null,
          total_gross: null,
          draft_preview_total_gross: '247.32',
          draft_line_count: 3,
          created_at: '2026-09-30T08:00:00.000Z',
        }),
      ])
      renderList('/workshop/estimates?status=DRAFT')

      const preview = screen.getByTestId('estimate-draft-preview')
      expect(preview).toHaveTextContent('247,32')
      expect(preview).toHaveTextContent(text.draft.preview)
      expect(preview).toHaveClass('italic')
      expect(screen.getByTestId('estimate-draft-created')).toHaveTextContent('30.09.2026')
      expect(screen.queryByTestId('estimate-draft-empty')).toBeNull()
    })

    it('WHEN a draft has no lines THEN it is marked "Ohne Positionen" instead of an amount', () => {
      mockList([row({ status: 'DRAFT', sent_at: null, total_gross: null, draft_preview_total_gross: '0.00', draft_line_count: 0 })])
      renderList('/workshop/estimates?status=DRAFT')

      expect(screen.getByTestId('estimate-draft-empty')).toHaveTextContent(text.draft.empty)
      expect(screen.queryByTestId('estimate-draft-preview')).toBeNull()
    })

    it('WHEN an estimate is sent THEN it keeps its fixed total and its sent date', () => {
      mockList([row({})])
      renderList('/workshop/estimates?status=SENT')

      expect(screen.queryByTestId('estimate-draft-preview')).toBeNull()
      expect(screen.queryByTestId('estimate-draft-created')).toBeNull()
      expect(screen.getAllByText(/1\.234,50/).length).toBeGreaterThan(0)
    })
  })

  it('asks the server for the deviating estimates when the chip is pressed', () => {
    mockList([row({})])
    renderList()

    fireEvent.click(screen.getByTestId('estimate-deviating-chip'))
    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ deviating: 'true', pagination: 'cursor' }),
      }),
    )
    expect(screen.getByTestId('estimate-deviating-chip')).toHaveAttribute('aria-pressed', 'true')

    // It combines with a chosen status (AND) instead of replacing it.
    fireEvent.click(screen.getByTestId('estimate-status-chip-APPROVED'))
    expect(screen.getByTestId('estimate-deviating-chip')).toHaveAttribute('aria-pressed', 'true')
    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ status: 'APPROVED', deviating: 'true' }),
      }),
    )
  })

  it('opens without a status and sends several chosen statuses as one list (OR)', () => {
    mockList([row({})])
    renderList()

    const params = () => vi.mocked(cursorListApi.useCursorList).mock.lastCall?.[0].params
    expect(params()).not.toHaveProperty('status')
    expect(screen.getByTestId('estimate-status-chip-ALL')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByTestId('estimate-status-chip-APPROVED'))
    fireEvent.click(screen.getByTestId('estimate-status-chip-SENT'))
    expect(params()).toMatchObject({ status: 'SENT,APPROVED' })
    expect(screen.getByTestId('estimate-status-chip-SENT')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('estimate-status-chip-APPROVED')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('estimate-status-chip-ALL')).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByTestId('estimate-status-chip-ALL'))
    expect(params()).not.toHaveProperty('status')
  })

  it('shows the empty state', () => {
    mockList([])
    renderList()

    expect(screen.getByText(text.empty)).toBeInTheDocument()
  })

  it('loads the next page only when asked on an ineligible sort (legacy Load more)', () => {
    mockList([row({})], { hasNextPage: true })
    renderList('/workshop/estimates?sortField=estimate_number&sortDirection=asc')

    fireEvent.click(screen.getByRole('button', { name: text.loadMore }))

    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('says that search and sort cover the loaded entries while more can be loaded on an ineligible sort', () => {
    mockList([row({})], { hasNextPage: true })
    renderList('/workshop/estimates?sortField=estimate_number&sortDirection=asc&search=KV')
    expect(screen.getByText(text.partialHint)).toBeInTheDocument()
    cleanup()

    mockList([row({})], { hasNextPage: true })
    renderList('/workshop/estimates?sortField=estimate_number&sortDirection=asc')
    expect(screen.getByText(text.partialHint)).toBeInTheDocument()
  })

  it('hides the load-more button on the last page and marks an expired validity', () => {
    mockList([row({ status: 'EXPIRED' })])
    renderList('/workshop/estimates?status=EXPIRED')

    expect(screen.queryByRole('button', { name: text.loadMore })).toBeNull()
    const cell = screen.getAllByText('15.10.2026')[0]!
    expect(cell.className).toContain('text-destructive')
    expect(within(screen.getByTestId('estimate-list-filters')).getByTestId('estimate-status-chip-EXPIRED')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('toggles secondary filters and displays active filter count on the mobile toggle', () => {
    mockList([row({})])
    renderList('/workshop/estimates?sentFrom=2026-10-01&older=1')

    const toggle = screen.getByTestId('estimate-filters-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('(2)')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById('estimate-secondary-filters')).toBeInTheDocument()
  })

  it('WHEN /workshop/estimates opens THEN the secondary filter form is collapsed on all viewports', () => {
    mockList([row({})])
    renderList()

    const toggle = screen.getByTestId('estimate-filters-toggle')
    expect(toggle).not.toHaveClass('sm:hidden')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('estimate-secondary-filters')).toBeNull()
  })
  describe('follow-up of sent estimates (AUT-1929)', () => {
    const DAY = 86_400_000
    const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString()

    it('WHEN the customer has a phone and call consent THEN the row has a tel: link and a customer link', () => {
      mockList([row({ customer_phone: '+43 660 1234567', phone_consent_allowed: true })])
      renderList()

      expect(within(customerCells()[0]!).getByRole('link', { name: '+43 660 1234567' })).toHaveAttribute('href', 'tel:+43 660 1234567')
      expect(screen.getByTestId('customer-name-link')).toHaveAttribute('href', '/customers/cust-1')
    })

    it('WHEN the customer has a second number THEN only the preferred one is a call link (AUT-4905)', () => {
      const further_phones = [{ phone: '0316 555123', kind: 'WORK' as const, note: null }]
      mockList([row({ customer_phone: '+43 660 1234567', phone_consent_allowed: true, further_phones })])
      renderList()

      // The customer cell of the desktop and the phone field of the phone list.
      const phoneCell = document.querySelector<HTMLElement>('td[data-column-id="customer_phone"]')
      for (const cell of [customerCells()[0]!, phoneCell!]) {
        expect(within(cell).getByRole('link', { name: '+43 660 1234567' })).toHaveAttribute('href', 'tel:+43 660 1234567')
        const others = within(cell).getByRole('button', { name: deCommon.customerPhones.others })
        fireEvent.click(others)
        const numbers = screen.getByRole('dialog', { name: deCommon.customerPhones.others })
        expect(numbers).toHaveTextContent('0316 555123Arbeit')
        expect(within(numbers).queryByRole('link')).not.toBeInTheDocument()
        fireEvent.click(others)
      }
    })

    it('WHEN the customer is blocked THEN the phone is plain text with a do-not-call badge', () => {
      mockList([
        row({
          customer_phone: '+43 660 1234567',
          phone_contact: 'BLOCKED',
          phone_consent_allowed: false,
        }),
      ])
      renderList()

      expect(screen.queryByRole('link', { name: '+43 660 1234567' })).toBeNull()
      expect(within(customerCells()[0]!).getByTestId('customer-no-call-badge')).toBeInTheDocument()
    })

    it('WHEN the customer is not blocked (unknown) THEN the phone shows without a do-not-call badge (AUT-2534)', () => {
      mockList([
        row({ version_id: 'v-a', customer_phone: '+43 660 1234567', phone_contact: 'UNKNOWN', phone_consent_allowed: false }),
        row({ version_id: 'v-b', customer_phone: '+43 660 7654321', phone_contact: 'GRANTED', phone_consent_allowed: true }),
      ])
      renderList()

      expect(within(customerCells()[0]!).getByText('+43 660 1234567')).toBeInTheDocument()
      expect(screen.queryAllByTestId('customer-no-call-badge')).toHaveLength(0)
    })

    it('WHEN only some customers are blocked THEN the badge shows only on their rows, not on every row (AUT-2534)', () => {
      mockList([
        row({ version_id: 'v-a', customer_phone: '+43 660 1', phone_contact: 'BLOCKED', phone_consent_allowed: false }),
        row({ version_id: 'v-b', customer_phone: '+43 660 2', phone_contact: 'UNKNOWN', phone_consent_allowed: true }),
        row({ version_id: 'v-c', customer_phone: '+43 660 3', phone_contact: 'GRANTED', phone_consent_allowed: true }),
      ])
      renderList()

      const badges = customerCells().map((cell) => within(cell).queryAllByTestId('customer-no-call-badge').length)
      expect(badges).toEqual([1, 0, 0])
    })

    it('WHEN the list holds a draft THEN it shows no follow-up "Stand" and no "Nachfassen" (AUT-2534)', () => {
      mockList([row({ status: 'DRAFT', sent_at: null, total_gross: null, draft_preview_total_gross: '0.00', draft_line_count: 0 })])
      renderList()

      expect(screen.queryByText(deVehicles.followUp.stand.OPEN)).toBeNull()
      expect(screen.queryByRole('button', { name: deVehicles.followUp.action })).toBeNull()
    })

    it.each([
      { days: 2, urgent: 'true' },
      { days: 10, urgent: 'false' },
    ])('WHEN a sent estimate has $days days left THEN it shows the time left, highlighted: $urgent', ({ days, urgent }) => {
      mockList([row({ valid_until: inDays(days) })])
      renderList()

      expect(screen.getByText(text.expiry.inDays.replace('{{count}}', String(days)))).toBeInTheDocument()
      expect(screen.getByTestId('estimate-expiry')).toHaveAttribute('data-urgent', urgent)
    })

    it('WHEN an estimate is expired THEN the validity is red with "abgelaufen"', () => {
      mockList([row({ status: 'EXPIRED', valid_until: inDays(-1) })])
      renderList('/workshop/estimates?status=EXPIRED')

      expect(screen.getByText(text.expiry.expired)).toBeInTheDocument()
    })

    it('WHEN the list is sorted by expiry THEN the estimate that runs out first comes first', () => {
      mockList([
        row({
          version_id: 'late',
          estimate_number: 'KV-LATE',
          valid_until: inDays(20),
        }),
        row({
          version_id: 'soon',
          estimate_number: 'KV-SOON',
          valid_until: inDays(1),
        }),
      ])
      renderList('/workshop/estimates?sortField=valid_until&sortDirection=asc')

      const numbers = screen.getAllByText(/^KV-(SOON|LATE)/).map((node) => node.textContent?.slice(0, 7))
      expect(numbers).toEqual(['KV-SOON', 'KV-LATE'])
    })

    it('WHEN nobody has followed up THEN the row is "Offen"; an entry is one line that opens who and note on tap', () => {
      mockList([
        row({ version_id: 'a', estimate_number: 'KV-A' }),
        row({
          version_id: 'b',
          estimate_number: 'KV-B',
          follow_up: {
            id: 'f1',
            outcome: 'NO_ANSWER',
            status: 'IN_PROGRESS',
            note: 'Mailbox besprochen',
            follow_up_on: null,
            actor_name: 'Max Muster',
            created_at: '2026-12-09T10:00:00.000Z',
            is_current: true,
          },
        }),
      ])
      renderList()

      expect(screen.getByText(deVehicles.followUp.stand.OPEN)).toBeInTheDocument()
      expect(screen.queryByText('Mailbox besprochen')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: `${deVehicles.followUp.outcomes.NO_ANSWER} · 09.12.` }))

      expect(screen.getByText(deVehicles.followUp.stand.IN_PROGRESS)).toBeInTheDocument()
      expect(screen.getByText(/Max Muster/)).toBeInTheDocument()
      expect(screen.getByText('Mailbox besprochen')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Work order' })).toBeNull()
    })

    it.each(['Enter', ' ', 'ArrowDown'])(
      'WHEN "%s" is pressed in the open follow-up details THEN the order does not open (AUT-3900)',
      (key) => {
        mockList([
          row({
            follow_up: {
              id: 'f1',
              outcome: 'NO_ANSWER',
              status: 'IN_PROGRESS',
              note: null,
              follow_up_on: null,
              actor_name: 'Max Muster',
              created_at: '2026-12-09T10:00:00.000Z',
              is_current: true,
            },
          }),
        ])
        renderList()
        fireEvent.click(screen.getByRole('button', { name: `${deVehicles.followUp.outcomes.NO_ANSWER} · 09.12.` }))
        const details = screen.getByRole('dialog', { name: deVehicles.followUp.title })

        fireEvent.keyDown(details, { key })

        expect(screen.queryByRole('heading', { name: 'Work order' })).toBeNull()
        expect(details).toBeInTheDocument()
        fireEvent.keyDown(details, { key: 'Escape' })
        expect(screen.queryByRole('dialog')).toBeNull()
      },
    )

    it('WHEN a customer name is long THEN the table limits it to two lines and keeps the full name (AUT-3900)', () => {
      const name = 'Autohaus Oberösterreich Nutzfahrzeuge GmbH'
      mockList([row({ customer_name: name, customer_phone: '+43 660 1234567', phone_consent_allowed: true })])
      renderList()

      const link = within(customerCells()[0]!).getByRole('link', { name })
      expect(within(link).getByTitle(name)).toHaveClass('line-clamp-2')
    })

    it('WHEN the list renders THEN number, customer, status, total and follow-up come first (AUT-3900)', () => {
      mockList([row({})])
      renderList()

      const ids = [...document.querySelectorAll('tr[data-table-row="true"] td[data-column-id]')].map((td) =>
        td.getAttribute('data-column-id'),
      )
      expect(ids.filter((id) => id !== 'customer_phone').slice(0, 5)).toEqual([
        'estimate_number',
        'customer_name',
        'status',
        'total_gross',
        'followUp',
      ])
    })

    it('WHEN the user has hidden the "Telefon" column THEN the customer cell shows no phone (AUT-3900)', () => {
      mockList([row({ customer_phone: '+43 660 1234567', phone_consent_allowed: true })])
      renderList('/workshop/estimates?cols=customer_phone')

      expect(screen.queryByText('+43 660 1234567')).toBeNull()
      expect(screen.queryByRole('link', { name: '+43 660 1234567' })).toBeNull()
    })

    it('WHEN the list opens on a phone THEN the phone shows once, as its own card field (AUT-3900)', () => {
      const originalWidth = window.innerWidth
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
      try {
        mockList([row({ customer_phone: '+43 660 1234567', phone_consent_allowed: true })])
        renderList()

        expect(screen.getAllByRole('link', { name: '+43 660 1234567' })).toHaveLength(1)
      } finally {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
      }
    })

    it('WHEN "Nachfassen" is clicked THEN the follow-up dialog opens for the estimate without opening the order', () => {
      mockList([row({})])
      renderList()

      fireEvent.click(screen.getByRole('button', { name: deVehicles.followUp.action }))

      expect(screen.getByRole('dialog')).toHaveTextContent(`${deVehicles.followUp.title} · KV-2026-0001`)
      expect(screen.queryByRole('heading', { name: 'Work order' })).toBeNull()
    })

    it('WHEN the row menu opens THEN it offers the follow-up action, which opens the dialog', () => {
      mockList([row({})])
      renderList()

      fireEvent.contextMenu(screen.getByText('W-123AB'))
      // The menu opens in a portal after the table, so its entry is the last button of that name.
      fireEvent.click(screen.getAllByRole('button', { name: text.actions.followUp }).at(-1)!)

      expect(screen.getByRole('dialog')).toHaveTextContent(`${deVehicles.followUp.title} · KV-2026-0001`)
    })

    it('WHEN the list opens with ?action=estimate.followUp&version=… (Cmd+K) THEN the dialog opens for that version', () => {
      mockList([row({})])
      renderList('/workshop/estimates?action=estimate.followUp&version=ver-9&number=KV-2026-0099')

      expect(screen.getByRole('dialog')).toHaveTextContent(`${deVehicles.followUp.title} · KV-2026-0099`)
    })

    it.each(['CONTACT_BLOCKED', 'NOT_REQUESTED', 'WINDOW_PASSED'] as const)(
      'GIVEN the call is blocked (%s) THEN "Nachfassen" is disabled and the reason stands visibly under it (AUT-2539)',
      (reason) => {
        mockList([row({ follow_up_call_block_reason: reason })])
        renderList()

        const button = screen.getByRole('button', { name: deVehicles.followUp.action })
        expect(button).toBeDisabled()
        const line = screen.getByTestId('disabled-reason')
        expect(line).toHaveTextContent(text.followUpBlocked[reason])
        expect(button).toHaveAttribute('aria-describedby', line.id)
      },
    )

    it('GIVEN the call is allowed THEN "Nachfassen" is enabled and no reason line shows (AUT-2539)', () => {
      mockList([row({})])
      renderList()

      expect(screen.getByRole('button', { name: deVehicles.followUp.action })).toBeEnabled()
      expect(screen.queryByTestId('disabled-reason')).toBeNull()
    })

    it('WHEN "Kunde will keine Anrufe" is clicked in the dialog THEN the customer is blocked once and the dialog closes (AUT-2539)', async () => {
      mockList([row({})])
      renderList()

      fireEvent.click(screen.getByRole('button', { name: deVehicles.followUp.action }))
      fireEvent.click(screen.getByRole('button', { name: text.actions.noCalls }))

      await waitFor(() => expect(blockCalls).toHaveBeenCalledWith('ver-1'))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    })

    it('GIVEN a role without estimate access THEN there is no follow-up button', () => {
      authState.role = 'TECH'
      mockList([row({})])
      renderList()

      expect(screen.queryByRole('button', { name: deVehicles.followUp.action })).toBeNull()
    })
  })

  it('offers "Neuer Kostenvoranschlag" to SALES and opens the dialog (AUT-1918)', () => {
    mockList([])
    renderList()

    fireEvent.click(screen.getByRole('button', { name: text.newEstimate }))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText(deWorkshop.estimateQuote.vehicleNeedsCustomer)).toBeInTheDocument()
  })

  it('opens the dialog from a Cmd+K / detail link and clears the link params (AUT-1918)', () => {
    mockList([])
    renderList(
      '/workshop/estimates?action=estimate.create&quoteCustomerId=11111111-1111-4111-8111-111111111111',
    )

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('location').textContent).not.toContain('action=')
    expect(screen.getByTestId('location').textContent).not.toContain('quoteCustomerId')
  })

  it('shows no "Neuer Kostenvoranschlag" to a role without estimate rights (403 matrix, AUT-1918)', () => {
    authState.role = 'TECH'
    mockList([])
    renderList('/workshop/estimates?action=estimate.create')

    expect(screen.queryByRole('button', { name: text.newEstimate })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
