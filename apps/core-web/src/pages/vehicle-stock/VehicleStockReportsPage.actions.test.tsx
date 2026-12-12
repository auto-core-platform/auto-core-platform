import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { downloadCsv } from '@/lib/csv'
import { useAccess } from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import { useAuthSession } from '@/api/auth-session'
import { useGlobalSearchPaletteContext } from '@/components/global-search/use-global-search-palette-context'
import VehicleStockReportsPage from './VehicleStockReportsPage'

vi.mock('@/api/vehicle-stock')
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [] }) }))
vi.mock('@/lib/csv', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/csv')>()), downloadCsv: vi.fn() }))
vi.mock('@/api/auth-session', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/auth-session')>()), useAuthSession: vi.fn() }))
vi.mock('@/components/global-search/use-global-search-record-data', () => ({
  useGlobalSearchRecordData: () => ({ isLoadingContext: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: vi.fn(), useRetryAccess: vi.fn() }))

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function renderPage(url = '/vehicle-stock/reports') {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}><VehicleStockReportsPage /></MemoryRouter>
    </QueryClientProvider>,
  )
}

const ageRow = {
  id: 'v1', make: 'Audi', model: 'A4', year: 2020, vin: null, plate: null, inventory_role: 'USED', stock_status: 'IN_STOCK',
  days_in_stock: 10, missing_stock_in_date: false, stock_in_date: '2026-07-01T00:00:00.000Z', age_bucket: '0_30',
  cost_basis: '100.00', asking_price: '200.00', asking_price_source: 'LISTING', calculated_profit: '60.67', location: null,
}

describe('VehicleStockReportsPage registry actions (AUT-1167)', () => {
  afterEach(cleanup)
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as unknown as ReturnType<typeof useAuthSession>)
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [ageRow],
        meta: { total: 50, page: 1, limit: 25, pageSize: 25, totalPages: 2, pageCount: 2 },
        summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
      data: { data: [], meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 }, totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null } },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
  })

  it('renders its buttons from the registry', () => {
    renderPage()
    const ids = Array.from(document.querySelectorAll('[data-action-id]')).map((node) => node.getAttribute('data-action-id'))
    expect(ids).toEqual(expect.arrayContaining([
      'vehicleStockReports.stock', 'vehicleStockReports.exportCsv', 'vehicleStockReports.showAge',
      'vehicleStockReports.showMargin', 'vehicleStockReports.bucketAll', 'vehicleStockReports.bucketOver90',
      'vehicleStockReports.previousPage', 'vehicleStockReports.nextPage',
    ]))
    expect(screen.getByRole('tab', { name: 'Rohertrag' })).toHaveAttribute('data-action-id', 'vehicleStockReports.showMargin')
  })

  it('exports with the same CSV from the page button and from the palette link', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [ageRow] as never, capped: false })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
    const fromButton = vi.mocked(downloadCsv).mock.calls[0]
    cleanup()
    vi.mocked(downloadCsv).mockClear()
    renderPage('/vehicle-stock/reports?action=vehicleStockReports.exportCsv')
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
    expect(vi.mocked(downloadCsv).mock.calls[0]).toEqual(fromButton)
  })

  it('names the parking spot, not the site, in the CSV header', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [ageRow] as never, capped: false })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
    const csv = String(vi.mocked(downloadCsv).mock.calls[0][0])
    const header = csv.split('\n')[0]
    expect(header).toContain('Stellplatz')
    expect(header).not.toContain('Standort')
  })

  it('runs palette tab and page actions with the page gate', async () => {
    renderPage('/vehicle-stock/reports?action=vehicleStockReports.nextPage')
    await waitFor(() => expect(screen.getByText(/2/, { selector: 'span' })).toBeInTheDocument())
    expect(vehicleStockApi.useVehicleStockAgeReport).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  })

  it('keeps the actions for SALES and hides them for a member without access', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('SALES'))
    renderPage()
    expect(document.querySelectorAll('[data-action-id]').length).toBeGreaterThan(0)
    cleanup()
    vi.mocked(useAccess).mockReturnValue(accessForRole(null))
    renderPage('/vehicle-stock/reports?action=vehicleStockReports.exportCsv')
    expect(document.querySelectorAll('[data-action-id]')).toHaveLength(0)
    expect(downloadCsv).not.toHaveBeenCalled()
  })

  it('shows the live page state in the real Cmd+K builder', async () => {
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as unknown as ReturnType<typeof useAuthSession>)
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [ageRow],
        meta: { total: 75, page: 1, limit: 25, pageSize: 25, totalPages: 3, pageCount: 3 },
        summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    function Probe() {
      const { contextSection } = useGlobalSearchPaletteContext(true, '')
      const states = Object.fromEntries((contextSection?.items ?? []).map((item) => [item.id, !item.disabled]))
      return <output data-testid="palette">{JSON.stringify(states)}</output>
    }
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/vehicle-stock/reports']}><VehicleStockReportsPage /><Probe /></MemoryRouter>
      </QueryClientProvider>,
    )
    const read = () => JSON.parse(screen.getByTestId('palette').textContent ?? '{}') as Record<string, boolean>
    await waitFor(() => expect(read()['vehicleStockReports.nextPage']).toBe(true))
    expect(read()['vehicleStockReports.previousPage']).toBe(false)
    expect(screen.getByRole('button', { name: 'Weiter' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Zurück' })).toBeDisabled()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    await waitFor(() => expect(read()['vehicleStockReports.bucketAll']).toBe(false))
  })
})
