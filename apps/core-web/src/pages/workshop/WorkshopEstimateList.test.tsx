import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
import { deWorkshop } from '@/test/de-workshop'
import WorkshopEstimateList from './WorkshopEstimateList'

const text = deWorkshop.estimateList

const authState = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role) }))
vi.mock('@/api/cursor-list', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/cursor-list')>()
  return { ...actual, useCursorList: vi.fn() }
})
vi.mock('@/api/workshop-estimates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop-estimates')>()
  return { ...actual, useWorkshopEstimateList: vi.fn() }
})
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
    sent_at: '2026-10-01T08:00:00.000Z',
    valid_until: '2026-10-15T08:00:00.000Z',
    decided_at: null,
    total_gross: '1234.50',
    current_total_gross: null,
    deviation_pct: null,
    deviates: false,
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
    data: { pages: [{ data: rows, meta: { page_size: 25, next_cursor: null } }] },
    isLoading: false,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage,
    ...overrides,
  } as unknown as ReturnType<typeof estimateApi.useWorkshopEstimateList>)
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

  it('asks for SENT by default and omits the repeated row status badge', () => {
    mockList([row({})])
    renderList()

    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        params: expect.objectContaining({ status: 'SENT', pagination: 'cursor' }),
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
      row({ version_id: 'ver-1', estimate_number: 'KV-2026-0001', status: 'SENT' }),
      row({ version_id: 'ver-2', estimate_number: 'KV-2026-0002', status: 'APPROVED' }),
    ])
    renderList('/workshop/estimates?status=ALL')

    expect(screen.getAllByText('Gesendet')).toHaveLength(2) // filter chip + row badge
    expect(screen.getAllByText('Freigegeben')).toHaveLength(2) // filter chip + row badge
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

  it('sends the chosen status, and SUPERSEDED once older versions are shown', () => {
    mockList([row({})])
    renderList()

    fireEvent.click(screen.getByTestId('estimate-status-chip-APPROVED'))
    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ status: 'APPROVED', pagination: 'cursor' }),
      }),
    )

    fireEvent.click(screen.getByTestId('estimate-filters-toggle'))
    fireEvent.click(screen.getByRole('checkbox', { name: text.filters.showOlder }))
    expect(vi.mocked(cursorListApi.useCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ status: 'SUPERSEDED', pagination: 'cursor' }),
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

    fireEvent.click(screen.getByTestId('estimate-status-chip-SENT'))
    expect(screen.getByTestId('estimate-deviating-chip')).toHaveAttribute('aria-pressed', 'false')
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
