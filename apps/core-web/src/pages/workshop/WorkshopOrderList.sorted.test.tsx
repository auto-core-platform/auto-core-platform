import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkshopOrderList from './WorkshopOrderList'
import * as workshopApi from '@/api/workshop'
import { accessForRole } from '@/access/test-access'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'

vi.mock('@/api/workshop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop')>()
  return { ...actual, useWorkshopOrders: vi.fn() }
})
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn(async () => ({ ok: true, json: async () => ({}) })) }))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({ WorkshopOrderIntakeDialog: () => null }))

const useWorkshopOrders = vi.mocked(workshopApi.useWorkshopOrders)

function mockOffsetList(total: number, pageCount: number, rows: number) {
  useWorkshopOrders.mockReturnValue({
    data: {
      data: Array.from({ length: rows }, (_, index) => ({
        id: `order-${index + 1}`,
        order_number: `WO-${index + 1}`,
        status: 'INTAKE',
        createdAt: '2026-01-01T00:00:00.000Z',
      })),
      meta: { total, pageCount, page: 1, pageSize: 50 },
    },
    isLoading: false,
  } as never)
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>
}

function renderList(search: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[`/workshop/orders${search}`]}>
            <WorkshopOrderList />
            <Search />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

const sorted = '?sortField=status&sortDirection=asc'

describe('WorkshopOrderList sorted view (AUT-4026)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('WHEN the list is sorted by a column THEN the match count stays on screen', () => {
    mockOffsetList(1211, 25, 2)
    renderList(sorted)

    expect(screen.getByTestId('data-table-count')).toHaveTextContent('1.211 Treffer')
  })

  it('WHEN the list is sorted THEN it asks for 50 rows at a time, as the unsorted list does', () => {
    mockOffsetList(1211, 25, 2)
    renderList(sorted)

    expect(useWorkshopOrders.mock.calls.at(-1)?.[0]).toMatchObject({ pageSize: 50, sortField: 'status' })
  })

  it('WHEN the address asks for a page behind the end THEN the last page is shown', async () => {
    mockOffsetList(1211, 25, 0)
    renderList(`${sorted}&page=999`)

    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('page=25'))
    expect(screen.getByTestId('search')).not.toHaveTextContent('999')
    await waitFor(() => expect(useWorkshopOrders.mock.calls.at(-1)?.[0]).toMatchObject({ page: 25 }))
  })

  it('WHEN nothing matches and the address asks for a later page THEN the page leaves the address and the count is 0', async () => {
    mockOffsetList(0, 0, 0)
    renderList(`${sorted}&page=3`)

    await waitFor(() => expect(screen.getByTestId('search')).not.toHaveTextContent('page='))
    expect(screen.getByTestId('data-table-count')).toHaveTextContent('0 Treffer')
  })

  it('WHEN the sorted list fails to load THEN no match count is claimed', () => {
    useWorkshopOrders.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch: vi.fn() } as never)
    renderList(`${sorted}&page=999`)

    expect(screen.queryByTestId('data-table-count')).not.toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('page=999')
  })
})
