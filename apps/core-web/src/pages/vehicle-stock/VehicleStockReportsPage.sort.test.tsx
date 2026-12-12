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

const ageFilters = () => vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mock.lastCall![0]!
const marginFilters = () => vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mock.lastCall![0]!

describe('VehicleStockReportsPage sorting and search', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({ data: emptyAge, isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({ data: emptyMargin, isLoading: false } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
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
    renderPage('/vehicle-stock/reports?q=XYZ')

    expect(screen.getByText('Kein Fahrzeug passt zur Suche.')).toBeInTheDocument()
  })

  it('WHEN the report request fails THEN the error with retry shows instead of the table and no raw keys show', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({ data: undefined, isLoading: false, isError: true } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage()

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sortieren nach Kostenbasis' })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/reports\.\w+/)
  })
})
