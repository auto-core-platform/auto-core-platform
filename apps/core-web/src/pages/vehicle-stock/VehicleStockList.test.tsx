import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchSearchGroups } from '@/api/search'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import deCommon from '../../../../../locales/de/common.json'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'
import { buildDataTableCsvFromDom } from '@/components/data-table/data-table-csv'
import VehicleStockList from './VehicleStockList'

vi.mock('@/api/vehicle-stock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicle-stock')>()),
  useVehicleStock: vi.fn(),
  useVehicleStockCursorList: vi.fn(),
  useDeleteVehiclePurchase: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/search')>()),
  fetchSearchGroups: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>
const row = { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, vin: 'WAUZZZ8K9BA000001', plate: 'W-1', color: 'Blau', stock_status: 'IN_STOCK' }

function renderAt(entry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[entry]}>
            <VehicleStockList />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

describe('VehicleStockList paging mode', () => {
  let restoreLayout: () => void

  beforeEach(() => {
    restoreLayout = mockListLayout()
    vi.clearAllMocks()
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [row], meta: { total: 1, page: 1, limit: 10, pageCount: 3 } },
      isLoading: false,
    })
    asMock(vehicleStockApi.useVehicleStockCursorList).mockReturnValue({
      rows: [row],
      tableProps: {
        isLoading: false,
        isFetching: false,
        isPlaceholderData: false,
        isError: false,
        onRetry: vi.fn(),
        hasUsableData: true,
        infinite: {
          queryKey: ['vehicle-stock', 'cursor-list', {}],
          hasNextPage: false,
          isFetchingNextPage: false,
          isFetchNextPageError: false,
          fetchNextPage: vi.fn(),
          totalCount: { count: 1, isCapped: false },
        },
      },
    })
  })

  afterEach(() => {
    cleanup()
    restoreLayout()
  })

  afterAll(settleVirtualizerTimers)

  it('flags a car with an open sale draft and offers the filter for it (AUT-3581)', async () => {
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [{ ...row, open_sale: { id: 'sale-1', sale_number: 'VS-2026-0007', customer_name: 'Max Mustermann' } }], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } },
      isLoading: false,
    })
    renderAt('/vehicle-stock')

    expect(await screen.findByTestId('stock-sale-draft-badge')).toHaveTextContent(deVehicleStock.stockList.saleDraftFilter)
    fireEvent.click(screen.getByRole('combobox', { name: deVehicleStock.stockList.statusFilterAria }))
    fireEvent.click(await screen.findByRole('option', { name: deVehicleStock.stockList.saleDraftFilter }))
    expect(asMock(vehicleStockApi.useVehicleStockCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: [{ field: 'stock_status', value: 'SALE_DRAFT' }] }),
      true,
    )
  })

  // AUT-3591: a typo offers the stored name; two equal cars are one suggestion that searches the list.
  it('WHEN a search has no hit THEN "Meinten Sie" offers the similar stock car once and searches for it', async () => {
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 0 } },
      isLoading: false,
    })
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {
      yield {
        type: 'stock_vehicle',
        results: ['v1', 'v2'].map((id) => ({
          type: 'stock_vehicle' as const, id, title: 'Volvo V60', subtitle: null, href: `/vehicle-stock/${id}`, score: 0.3, fuzzy: true as const,
        })),
      }
    })
    renderAt('/vehicle-stock?search=Volvvo')

    const suggestion = await screen.findByRole('button', { name: 'Volvo V60' })
    expect(screen.getByTestId('list-suggestions')).toHaveTextContent(deCommon.dataTable.didYouMean)
    expect(fetchSearchGroups).toHaveBeenCalledWith('Volvvo', ['stock_vehicle'], expect.any(AbortSignal))

    fireEvent.click(suggestion)

    await vi.waitFor(() => expect(asMock(vehicleStockApi.useVehicleStock)).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'Volvo V60' }),
      expect.anything(),
    ))
  })

  it('marks a car with open arrival findings as not deliverable', async () => {
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [{ ...row, not_deliverable: true }], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } },
      isLoading: false,
    })
    renderAt('/vehicle-stock')
    expect((await screen.findAllByText(deVehicleStock.arrival.notDeliverable)).length).toBeGreaterThan(0)
  })

  it('names an open trade-in and offers no delete for it (AUT-3586)', async () => {
    const draft = { ...row, id: 'p-1', draft_purchase_id: 'p-1', stock_status: 'PURCHASE_DRAFT', purchase_number: 'VP-7', created_at: '2000-01-01T00:00:00.000Z' }
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [{ ...draft, trade_in_pending: true }], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } },
      isLoading: false,
    })
    renderAt('/vehicle-stock?filter_stock_status=PURCHASE_DRAFT')

    expect((await screen.findAllByText(deVehicleStock.stockList.tradeInPending)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: deVehicleStock.stockList.draftDelete })).not.toBeInTheDocument()
    expect(screen.queryByText(deVehicleStock.stockList.draftStale)).not.toBeInTheDocument()
  })

  // AUT-890/AUT-1694: only the draft filter lists purchase drafts, which the API pages by offset; "all statuses" keeps its pages.
  it.each([
    { entry: '/vehicle-stock', infinite: false },
    { entry: '/vehicle-stock?filter_stock_status=ON_ORDER', infinite: true },
    { entry: '/vehicle-stock?filter_stock_status=PURCHASE_DRAFT', infinite: false },
    { entry: '/vehicle-stock?filter_stock_status=IN_STOCK&sortField=unknown_col', infinite: false },
    { entry: '/vehicle-stock?filter_stock_status=IN_STOCK&sortField=stock_status', infinite: true },
    { entry: '/vehicle-stock?filter_stock_status=IN_STOCK', infinite: true },
    { entry: '/vehicle-stock?filter_stock_status=RESERVED&sortField=make&sortDirection=desc', infinite: true },
  ])('WHEN $entry is opened THEN infinite mode is $infinite', ({ entry, infinite }) => {
    renderAt(entry)

    expect(asMock(vehicleStockApi.useVehicleStock)).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: !infinite }),
    )
    expect(asMock(vehicleStockApi.useVehicleStockCursorList)).toHaveBeenLastCalledWith(expect.anything(), infinite)
    if (infinite) {
      expect(screen.queryByRole('button', { name: deCommon.dataTable.next })).not.toBeInTheDocument()
      expect(screen.getByText('1 Treffer')).toBeInTheDocument()
    } else {
      expect(screen.getByRole('button', { name: deCommon.dataTable.next })).toBeInTheDocument()
      expect(screen.queryByText('1 Treffer')).not.toBeInTheDocument()
    }
  })

  // AUT-890: choosing a draft-free status in the select is what switches the list to infinite mode.
  it('WHEN a status is chosen in the filter THEN the list switches to infinite mode with that status filter', async () => {
    renderAt('/vehicle-stock')

    fireEvent.click(screen.getByRole('combobox', { name: deVehicleStock.stockList.statusFilterAria }))
    fireEvent.click(await screen.findByRole('option', { name: 'Auf Lager' }))

    expect(asMock(vehicleStockApi.useVehicleStockCursorList)).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: [{ field: 'stock_status', value: 'IN_STOCK' }] }),
      true,
    )
  })

  // AUT-952: Kompakte Texte — no repeated "Auf Lager" badge on IN_STOCK rows; year remains visible on mobile.
  it('WHEN in-stock and reserved rows are rendered THEN IN_STOCK omits Auf Lager badge and year keeps mobile subtitle slot', () => {
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: {
        data: [
          row,
          { ...row, id: 'veh-2', make: 'BMW', model: '320d', year: 2021, stock_status: 'RESERVED' },
        ],
        meta: { total: 2, page: 1, limit: 10, pageCount: 1 },
      },
      isLoading: false,
    })

    renderAt('/vehicle-stock')

    expect(screen.queryByText('Auf Lager')).not.toBeInTheDocument()
    expect(screen.getByText('Reserviert')).toBeInTheDocument()
    expect(screen.getByText('2020')).toBeInTheDocument()
  })

  // AUT-1063: Kompakte Texte — no subtitle under page title.
  it('WHEN VehicleStockList renders THEN no subtitle sits under the page title', () => {
    renderAt('/vehicle-stock')
    expect(screen.queryByText(deVehicleStock.stockList.description)).not.toBeInTheDocument()
  })

  // AUT-1694: drafts read as drafts (badge, VP number, age, visible delete), never as "Bestellt".
  it('WHEN a purchase draft row is listed THEN it shows the draft badge, VP number, age and a visible delete button', () => {
    const created = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString()
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: {
        data: [{ ...row, id: 'p-1', draft_purchase_id: 'p-1', purchase_number: 'VP-2026-0007', created_at: created, stock_status: 'PURCHASE_DRAFT' }],
        meta: { total: 1, page: 1, limit: 10, pageCount: 1 },
      },
      isLoading: false,
    })

    renderAt('/vehicle-stock?filter_stock_status=PURCHASE_DRAFT')

    expect(screen.getByTestId('stock-draft-status')).toHaveTextContent('Ankauf-Entwurf')
    expect(screen.queryByText('Bestellt')).not.toBeInTheDocument()
    expect(screen.getByText(/VP-2026-0007 · angelegt vor 9 Tagen/)).toBeInTheDocument()
    expect(screen.getByTestId('stock-draft-stale-badge')).toHaveTextContent('Aufräumen')
    expect(screen.getByRole('button', { name: deVehicleStock.stockList.draftDelete })).toBeInTheDocument()

    // CSV: the draft marking and VP number are exported, the action label is not.
    const columns = ['make', 'stock_status'].map((id) => ({ id, accessorFn: () => '', columnDef: { meta: { label: id } } }))
    const csv = buildDataTableCsvFromDom(
      columns as unknown as Parameters<typeof buildDataTableCsvFromDom>[0],
      Array.from(document.querySelectorAll('[data-table-row]')),
    )
    expect(csv).toContain('Ankauf-Entwurf')
    expect(csv).toContain('VP-2026-0007 · angelegt vor 9 Tagen')
    expect(csv).not.toContain(deVehicleStock.stockList.draftDelete)
  })

  it('WHEN the draft list is empty THEN the table shows its empty state', () => {
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } },
      isLoading: false,
    })
    renderAt('/vehicle-stock?filter_stock_status=PURCHASE_DRAFT')
    expect(screen.queryByTestId('stock-draft-status')).not.toBeInTheDocument()
    expect(screen.getByText(deCommon.dataTable.noResults)).toBeInTheDocument()
  })

  const filterBox = (name: string) => screen.getByRole('textbox', { name })
  const lastOffsetQuery = () => asMock(vehicleStockApi.useVehicleStock).mock.lastCall?.[0]

  it('WHEN make, price and standing days are typed THEN the list is queried with all three combined', async () => {
    renderAt('/vehicle-stock')

    fireEvent.change(filterBox(deVehicleStock.stockList.filters.make), { target: { value: 'Audi' } })
    fireEvent.change(filterBox(deVehicleStock.stockList.filters.priceMax), { target: { value: '15.000' } })
    fireEvent.change(filterBox(deVehicleStock.stockList.filters.standingOver), { target: { value: '90' } })

    await waitFor(() =>
      expect(lastOffsetQuery()?.filters).toEqual([
        { field: 'brand', value: 'Audi' },
        { field: 'price_max', value: '15000' },
        { field: 'standing_days_over', value: '90' },
      ]),
    )
  })

  it.each(['15.000,00', '15,000.00', '15000,5'])('WHEN %s is typed key by key as price THEN the cents are not part of the number', async (typed) => {
    renderAt('/vehicle-stock')
    const box = filterBox(deVehicleStock.stockList.filters.priceMax)

    for (let length = 1; length <= typed.length; length += 1) {
      const before = (box as HTMLInputElement).value
      fireEvent.change(box, { target: { value: before + typed[length - 1] } })
    }

    expect(box).toHaveValue(typed)
    await waitFor(() => expect(lastOffsetQuery()?.filters).toEqual([{ field: 'price_max', value: '15000' }]))
  })

  it('WHEN the address carries filters THEN the boxes show them again, and clearing one removes it', async () => {
    renderAt('/vehicle-stock?filter_brand=Audi&filter_price_max=15000&filter_standing_days_over=90')

    expect(filterBox(deVehicleStock.stockList.filters.make)).toHaveValue('Audi')
    expect(filterBox(deVehicleStock.stockList.filters.priceMax)).toHaveValue('15000')
    expect(filterBox(deVehicleStock.stockList.filters.standingOver)).toHaveValue('90')

    fireEvent.change(filterBox(deVehicleStock.stockList.filters.priceMax), { target: { value: '' } })

    await waitFor(() =>
      expect(lastOffsetQuery()?.filters.map((filter: { field: string }) => filter.field)).toEqual([
        'brand',
        'standing_days_over',
      ]),
    )
  })

  it('WHEN the price header is clicked THEN the list is queried by price on offset paging', () => {
    renderAt('/vehicle-stock?filter_stock_status=IN_STOCK')

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.stockList.columns.price }))

    expect(lastOffsetQuery()?.sortField).toBe('listing_price')
    expect(asMock(vehicleStockApi.useVehicleStockCursorList)).toHaveBeenLastCalledWith(expect.anything(), false)
  })
})
