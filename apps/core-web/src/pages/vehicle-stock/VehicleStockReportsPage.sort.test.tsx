import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import VehicleStockReportsPage from './VehicleStockReportsPage'

vi.mock('@/api/vehicle-stock')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN'), useRetryAccess: vi.fn() }))

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function UrlProbe() {
  const { search } = useLocation()
  return <output data-testid="url">{search}</output>
}

function renderPage(entry = '/vehicle-stock/reports') {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}><VehicleStockReportsPage /><UrlProbe /></MemoryRouter>
    </QueryClientProvider>,
  )
}

const emptyAge = {
  data: [], meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
}
const emptyMargin = {
  data: [], meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, by_inventory_role: {} },
}

const ageRow = {
  id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2020, vin: 'WAUZZZ', plate: 'W-123AB', inventory_role: 'USED', stock_status: 'IN_STOCK',
  days_in_stock: 95, missing_stock_in_date: false, stock_in_date: '2026-07-01T00:00:00.000Z', age_bucket: '91_180',
  cost_basis: '12345.60', asking_price: '15000.00', asking_price_source: 'LISTING', calculated_profit: '181.07', location: 'Halle 1',
}
const marginRow = {
  id: 'sale-1', sale_number: 'VS-1', vehicle_id: 'vehicle-1', invoice_id: 'inv-1', invoice_number: 'R-1', buyer_name: 'Max Muster', make: 'Audi', model: 'A4', year: 2020,
  inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9500.00', cost_basis_snapshot: '10000.00',
  gross_margin_eur: '-500.00', gross_margin_percent: '-5.00', days_to_sell: 40, margin_taxed: true,
}
const withRow = <T extends { data: unknown[] }>(report: T, row: unknown) => ({ ...report, data: [row] })

const ageFilters = () => vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mock.lastCall![0]!
const marginFilters = () => vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mock.lastCall![0]!

describe('VehicleStockReportsPage sorting and search', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({ data: withRow(emptyAge, ageRow), isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({ data: withRow(emptyMargin, marginRow), isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
  })

  it('WHEN the cost basis header is clicked THEN the age report is requested highest first and the URL holds the sort', async () => {
    renderPage()
    expect(ageFilters().sort).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: 'Sortieren nach Kostenbasis' }))

    await waitFor(() => expect(ageFilters().sort).toBe('cost_basis:desc'))
    expect(screen.getByTestId('url')).toHaveTextContent('sort=cost_basis%3Adesc')
    expect(screen.getByRole('columnheader', { name: /Kostenbasis/ })).toHaveAttribute('aria-sort', 'descending')
  })

  it('WHEN a header is clicked repeatedly THEN it cycles descending, ascending and back to the default order', async () => {
    renderPage()
    const button = () => screen.getByRole('button', { name: 'Sortieren nach Standzeit' })

    fireEvent.click(button())
    await waitFor(() => expect(ageFilters().sort).toBe('days_in_stock:desc'))
    fireEvent.click(button())
    await waitFor(() => expect(ageFilters().sort).toBe('days_in_stock:asc'))
    fireEvent.click(button())
    await waitFor(() => expect(ageFilters().sort).toBeUndefined())
    expect(screen.getByTestId('url')).not.toHaveTextContent('sort=')
  })

  it('WHEN the page opens with a sort in the URL THEN the report is requested sorted and the header shows it', () => {
    renderPage('/vehicle-stock/reports?sort=asking_price%3Aasc')

    expect(ageFilters().sort).toBe('asking_price:asc')
    expect(screen.getByRole('columnheader', { name: /Angebotspreis/ })).toHaveAttribute('aria-sort', 'ascending')
  })

  it('WHEN the margin tab is open THEN gross margin sorts the margin report and the age sort is dropped', async () => {
    renderPage('/vehicle-stock/reports?sort=cost_basis%3Adesc')
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sortieren nach Rohertrag' })).toBeInTheDocument())
    expect(marginFilters().sort).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Sortieren nach Rohertrag' }))
    await waitFor(() => expect(marginFilters().sort).toBe('gross_margin_eur:desc'))
    fireEvent.click(screen.getByRole('button', { name: 'Sortieren nach Rohertrag' }))
    await waitFor(() => expect(marginFilters().sort).toBe('gross_margin_eur:asc'))
    expect(within(screen.getByRole('table')).getByRole('button', { name: 'Sortieren nach Rohertrag % v. Umsatz' })).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getByRole('button', { name: 'Sortieren nach Rechnungsdatum' })).toBeInTheDocument()
  })

  it('WHEN a plate is typed THEN the age report is searched after the pause and the URL holds the term', async () => {
    renderPage()

    fireEvent.change(screen.getByRole('searchbox', { name: 'Fahrzeug suchen' }), { target: { value: ' W-123AB ' } })

    await waitFor(() => expect(ageFilters().q).toBe('W-123AB'))
    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('q=W-123AB'))
  })

  it('WHEN the search finds nothing THEN the empty state names the search', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({ data: emptyAge, isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage('/vehicle-stock/reports?q=XYZ')

    expect(screen.getByText('Kein Fahrzeug passt zur Suche.')).toBeInTheDocument()
  })

  it('AUT-1735: WHEN the empty state reset is clicked THEN search and filters are cleared and the URL is clean', async () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({ data: emptyAge, isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage('/vehicle-stock/reports?q=XYZ&bucket=over_180&inventory_role=NEW')

    fireEvent.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }))

    await waitFor(() => expect(screen.getByTestId('url')).not.toHaveTextContent(/q=|bucket=|inventory_role=/))
    expect(ageFilters().q).toBeUndefined()
  })

  it('AUT-1735: WHEN the margin empty state reset is clicked THEN the period returns to the year-to-date default', async () => {
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({ data: emptyMargin, isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
    renderPage('/vehicle-stock/reports?tab=margin&from=2026-01-01&to=2026-01-31')

    fireEvent.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }))

    await waitFor(() => expect(marginFilters().to).not.toBe('2026-01-31'))
  })

  it('WHEN the report request fails THEN the error with retry shows instead of the table and no raw keys show', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({ data: undefined, isLoading: false, isError: true } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage()

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sortieren nach Kostenbasis' })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/reports\.\w+/)
  })
})
