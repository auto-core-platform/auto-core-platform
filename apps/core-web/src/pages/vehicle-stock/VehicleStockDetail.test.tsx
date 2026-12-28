import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as vehicleStockApi from '@/api/vehicle-stock'
import * as workshopApi from '@/api/workshop'
import { toast } from 'sonner'
import { deVehicleStock } from '@/test/de-vehicleStock'
import errorsDe from '../../../../../locales/de/errors.json'
import VehicleStockDetail from './VehicleStockDetail'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/vehicle-stock')
vi.mock('@/api/vehicle-test-drives', () => ({
  useVehicleTestDrives: () => ({ data: { data: [] }, isError: false }),
  useCreateVehicleTestDrive: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
const mySites = vi.hoisted(() => ({ data: [{ id: 'site-wien' }] as Array<{ id: string }> }))
vi.mock('@/api/sites', () => ({ useMySites: () => mySites }))
vi.mock('@/api/vehicle-stock-move', () => ({
  useVehicleMoveTargets: () => ({ data: { sites: [] }, isError: false }),
  useMoveVehicleSite: () => ({ mutate: vi.fn(), reset: vi.fn(), error: null, isPending: false }),
}))
vi.mock('@/api/vehicle-listing', () => ({ useVehicleListing: () => ({ data: null, isLoading: false, isError: false }) }))
vi.mock('@/api/vehicle-stock-photos', async (original) => ({
  ...await original<typeof import('@/api/vehicle-stock-photos')>(),
  useVehicleStockPhotos: () => ({ data: [] }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/workshop', () => ({
  useCreateWorkshopOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateWorkshopTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useWorkshopOrders: vi.fn(),
}))
vi.mock('@/api/customers', () => ({
  useCustomer: () => ({ data: undefined }),
  useCustomers: () => ({ data: { data: [{ id: 'cust-9', type: 'PRIVATE', first_name: 'Pilot', last_name: 'Customer' }] } }),
}))

const stockVehicle = {
  id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, vin: 'WAUZZZ8K9BA000001', stock_status: 'IN_STOCK',
  cost_basis: '12345.60', mileage: 1000, color: 'Schwarz', key_number: null, registration_certificate_no: null,
  reserved_for_customer: null, ledger_entries: [] as Array<{ id: string; entry_type: string; amount: string }>,
}

function mockDetail(result: { data?: unknown; isLoading?: boolean; error?: Error | null }) {
  vi.mocked(vehicleStockApi.useVehicleStockDetail).mockReturnValue(
    result as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockDetail>,
  )
}

function mockPrepOrders(result: { data?: unknown; isLoading?: boolean; isError?: boolean }) {
  vi.mocked(workshopApi.useWorkshopOrders).mockReturnValue(
    { isLoading: false, isError: false, ...result } as unknown as ReturnType<typeof workshopApi.useWorkshopOrders>,
  )
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/vehicle-stock/veh-1']}>
        <Routes><Route path="/vehicle-stock/:vehicleId" element={<VehicleStockDetail />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('VehicleStockDetail (AUT-659)', () => {
  afterEach(cleanup)
  beforeEach(() => {
    vi.clearAllMocks()
    mySites.data = [{ id: 'site-wien' }]
    mockPrepOrders({ data: { data: [] } })
    vi.mocked(vehicleStockApi.useCreateVehicleCost).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof vehicleStockApi.useCreateVehicleCost>,
    )
    vi.mocked(vehicleStockApi.useReverseVehicleCost).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof vehicleStockApi.useReverseVehicleCost>,
    )
    vi.mocked(vehicleStockApi.usePatchVehicleStock).mockReturnValue(
      { mutateAsync: vi.fn() } as unknown as ReturnType<typeof vehicleStockApi.usePatchVehicleStock>,
    )
  })

  it('WHEN the user works at one site only THEN no site change is offered (AUT-3590)', () => {
    mockDetail({ data: stockVehicle })
    renderPage()

    expect(screen.queryByRole('button', { name: deVehicleStock.moveSite.action })).toBeNull()
  })

  it('WHEN the user has a second site THEN "Standort wechseln" opens the dialog (AUT-3590)', async () => {
    mySites.data = [{ id: 'site-wien' }, { id: 'site-graz' }]
    mockDetail({ data: stockVehicle })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.moveSite.action }))

    expect(await screen.findByRole('dialog')).toHaveTextContent(deVehicleStock.moveSite.noSites)
  })

  // Regression (AUT-883 validation): a failed load (404/500) kept the loading skeleton on screen for ever.
  it('WHEN the stock vehicle cannot be loaded THEN the error is shown instead of the loading state', () => {
    mockDetail({ data: undefined, isLoading: false, error: new Error('Failed to fetch vehicle') })
    renderPage()

    expect(screen.getByRole('alert')).toHaveTextContent(deVehicleStock.stockDetail.loadFailed)
    expect(screen.queryByRole('status')).toBeNull()
  })

  // Regression: the loading state was a bare text line instead of a skeleton.
  it('WHEN the vehicle stock detail is loading THEN a Skeleton is shown instead of the loading text', async () => {
    mockDetail({ data: undefined, isLoading: true })
    const { container } = renderPage()

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(deVehicleStock.stockDetail.loading)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  // Regression: the empty ledger was an ad-hoc paragraph, not the shared Empty.
  it('WHEN the ledger has no entries THEN the shared Empty is shown with the German text', () => {
    mockDetail({ data: stockVehicle })
    const { container } = renderPage()

    const empties = [...container.querySelectorAll('[data-slot="empty"]')]
    expect(empties.some((empty) => empty.textContent?.includes(deVehicleStock.stockDetail.noLedger))).toBe(true)
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('WHEN mileage and first registration are shown THEN they use de-AT formats and edit stays raw', () => {
    mockDetail({ data: { ...stockVehicle, mileage: 21800, first_registration_date: '2021-03-15T00:00:00.000Z' } })
    renderPage()

    expect(screen.getByText('21.800 km')).toBeInTheDocument()
    expect(screen.getByText('15.03.2021')).toBeInTheDocument()
    expect(screen.queryByText('21800')).toBeNull()
    expect(screen.queryByText('2021-03-15')).toBeNull()

    fireEvent.click(screen.getByText('21.800 km'))
    expect(screen.getByDisplayValue('21800')).toBeInTheDocument()

    fireEvent.click(screen.getByText('15.03.2021'))
    expect(screen.getByDisplayValue('2021-03-15')).toBeInTheDocument()
  })

  // Regression: the ledger was a hand-built raw <table>.
  it('WHEN the vehicle stock detail renders THEN the ledger is a ui/table and every entry is still shown', () => {
    mockDetail({
      data: {
        ...stockVehicle,
        ledger_entries: [
          { id: 'l1', entry_type: 'PURCHASE', amount: '12345.60' },
          { id: 'l2', entry_type: 'COST', amount: '250.00' },
        ],
      },
    })
    const { container } = renderPage()

    const region = screen.getByRole('region', { name: 'Scrollbare Tabelle' })
    expect(container.querySelectorAll('table')).toHaveLength(1)
    expect(region.contains(container.querySelector('table'))).toBe(true)
    const table = within(region)
    expect(table.getByText(deVehicleStock.stockDetail.ledgerTypes.PURCHASE)).toBeInTheDocument()
    expect(table.getAllByText(/12\.345,60/).length).toBeGreaterThan(0)
    expect(table.getByText('COST')).toBeInTheDocument()
    expect(table.getByText(/250,00/)).toBeInTheDocument()
  })

  it.each(['NEW', 'DEMO'])('WHEN the vehicle is %s THEN "Verkaufen" stays enabled', (role) => {
    mockDetail({ data: { ...stockVehicle, inventory_role: role } })
    renderPage()

    expect(screen.getByRole('button', { name: deVehicleStock.stockDetail.sell, hidden: true })).toBeEnabled()
  })

  it('WHEN the vehicle is USED THEN "Verkaufen" stays enabled', () => {
    mockDetail({ data: { ...stockVehicle, inventory_role: 'USED' } })
    renderPage()

    expect(screen.getByRole('button', { name: deVehicleStock.stockDetail.sell, hidden: true })).toBeEnabled()
  })

  // Scenario 4 (reserve): the reservation is a shared-resource write, so it waits for the server and only the dialog's save shows pending.
  it('WHEN a customer is reserved in the dialog THEN only the save button is pending and the page waits for the server', async () => {
    let resolvePatch: ((value: unknown) => void) | undefined
    const mutateAsync = vi.fn().mockReturnValue(new Promise((resolve) => { resolvePatch = resolve }))
    vi.mocked(vehicleStockApi.usePatchVehicleStock).mockReturnValue(
      { mutateAsync } as unknown as ReturnType<typeof vehicleStockApi.usePatchVehicleStock>,
    )
    mockDetail({ data: stockVehicle })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.reservation.reserve }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    fireEvent.click(within(dialog).getByRole('button', { name: deVehicleStock.reservation.save }))

    expect(mutateAsync).toHaveBeenCalledWith({
      reserved_for_customer_id: 'cust-9',
      expected_reserved_for_customer_id: null,
      expected_reserved_at: null,
      reserved_until: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      reservation_note: null,
      reservation_deposit: null,
    })
    expect(within(dialog).getByRole('button', { name: deVehicleStock.reservation.save })).toBeDisabled()
    expect(screen.getByRole('button', { name: deVehicleStock.stockDetail.sell, hidden: true })).toBeEnabled()

    await act(async () => resolvePatch?.({}))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  // Scenario 2/3 for the stock detail: the editor closes at once, a rejection leaves a marker and a 403 gets the permission text.
  it.each([
    { name: 'a rejection', error: new Error('rejected'), toastText: deVehicleStock.stockDetail.saveFailed },
    { name: 'HTTP 403', error: Object.assign(new Error('Forbidden resource'), { status: 403 }), toastText: errorsDe.codes.HTTP_403 },
  ])('WHEN the server answers $name to a color edit THEN a marker names the vehicle and field and the toast is right', async ({ error, toastText }) => {
    const mutateAsync = vi.fn().mockRejectedValue(error)
    vi.mocked(vehicleStockApi.usePatchVehicleStock).mockReturnValue(
      { mutateAsync } as unknown as ReturnType<typeof vehicleStockApi.usePatchVehicleStock>,
    )
    mockDetail({ data: stockVehicle })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Schwarz' }))
    const input = screen.getByPlaceholderText(deVehicleStock.stockDetail.color)
    fireEvent.change(input, { target: { value: 'Rot' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '2020 Audi A4: Farbe nicht gespeichert, vorheriger Wert wiederhergestellt.',
    )
    expect(mutateAsync).toHaveBeenCalledWith({ color: 'Rot' })
    expect(toast.error).toHaveBeenCalledWith(toastText)
    expect(screen.queryByPlaceholderText(deVehicleStock.stockDetail.color)).not.toBeInTheDocument()
  })
})

describe('VehicleStockDetail of a sold car (AUT-3598)', () => {
  afterEach(cleanup)

  it('WHEN the detail carries a sold sale THEN no reserve, sell, prep or listing action shows', () => {
    mockDetail({
      data: {
        ...stockVehicle,
        stock_status: null,
        inventory_role: 'CUSTOMER',
        purchases: [],
        sold_sale: {
          id: 'sale-1', sale_number: 'VS-1', sold_on: '2026-01-20T10:00:00.000Z', buyer_name: 'Susi Sorglos',
          sale_price: '24000.00', days_to_sell: 41, invoice: { id: 'inv-1', invoice_number: 'RE-1' },
        },
      },
    })
    renderPage()

    expect(screen.getByTestId('stock-sold-notice')).toHaveTextContent('Susi Sorglos')
    for (const name of [
      deVehicleStock.reservation.reserve,
      deVehicleStock.stockDetail.sell,
      deVehicleStock.stockDetail.stockPrep,
      deVehicleStock.listing.title,
    ]) {
      expect(screen.queryByRole('button', { name, hidden: true })).toBeNull()
    }
  })
})
