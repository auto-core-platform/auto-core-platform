import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import deCommon from '../../../../../locales/de/common.json'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'
import VehicleStockList from './VehicleStockList'

vi.mock('@/api/vehicle-stock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicle-stock')>()),
  useVehicleStock: vi.fn(),
  useVehicleStockCursorList: vi.fn(),
  useDeleteVehiclePurchase: () => ({ mutateAsync: vi.fn() }),
}))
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

  // AUT-890: the API refuses cursor paging for "all statuses" (merged draft purchases), so that view keeps its pages.
  it.each([
    { entry: '/vehicle-stock', infinite: false },
    { entry: '/vehicle-stock?filter_stock_status=ON_ORDER', infinite: false },
    { entry: '/vehicle-stock?filter_stock_status=IN_STOCK&sortField=unknown_col', infinite: false },
    { entry: '/vehicle-stock?filter_stock_status=IN_STOCK&sortField=stock_status', infinite: true },
    { entry: '/vehicle-stock?filter_stock_status=IN_STOCK', infinite: true },
    { entry: '/vehicle-stock?filter_stock_status=SOLD&sortField=make&sortDirection=desc', infinite: true },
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
  // AUT-1695: Verkaufsleiter sees Standtage, price, km, type and reserving customer; long-standers are flagged.
  it('WHEN rows with standing time are rendered THEN Standtage, price, km, Art and Reserviert für show with tier flags', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: {
        data: [
          {
            ...row,
            id: 'veh-old',
            make: 'Volvo',
            model: 'V60',
            stock_received_at: daysAgo(220),
            listing_price_gross_eur: '24990.00',
            mileage: 45000,
            inventory_role: 'USED',
            stock_status: 'RESERVED',
            reserved_for_customer: { id: 'c1', first_name: 'Eva', last_name: 'Huber' },
          },
          { ...row, id: 'veh-mid', stock_received_at: daysAgo(120), inventory_role: 'DEMO' },
          { ...row, id: 'veh-new', stock_received_at: daysAgo(2), inventory_role: 'NEW' },
        ],
        meta: { total: 3, page: 1, limit: 10, pageCount: 1 },
      },
      isLoading: false,
    })

    renderAt('/vehicle-stock')

    const tiers = screen.getAllByTestId('stock-standing-days').map((el) => el.getAttribute('data-tier'))
    expect(tiers).toEqual(['critical', 'warning', 'normal'])
    expect(screen.getByText('220 T.')).toBeInTheDocument()
    expect(screen.getByLabelText('Langsteher: 220 Tage')).toBeInTheDocument()
    expect(screen.getByText(/24\.990/)).toBeInTheDocument()
    expect(screen.getByText(/45\.000/)).toBeInTheDocument()
    expect(screen.getByText('Eva Huber')).toBeInTheDocument()
    expect(screen.getByText('Vorführwagen')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: new RegExp(deVehicleStock.stockList.columns.standingDays) }).length).toBeGreaterThan(0)
  })

  it('WHEN a row has no receipt date, price or reservation THEN the cells show a dash instead of a flag', () => {
    asMock(vehicleStockApi.useVehicleStock).mockReturnValue({
      data: { data: [{ ...row, stock_received_at: null, inventory_role: 'USED', mileage: null }], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } },
      isLoading: false,
    })
    renderAt('/vehicle-stock')
    expect(screen.queryByTestId('stock-standing-days')).not.toBeInTheDocument()
  })
})


