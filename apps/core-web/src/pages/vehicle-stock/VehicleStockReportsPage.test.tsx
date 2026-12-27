import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { triggerBlobDownload } from '@/lib/download'
import { toast } from 'sonner'
import VehicleStockReportsPage from './VehicleStockReportsPage'

vi.mock('@/api/vehicle-stock')
const accessRole = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.current), useRetryAccess: vi.fn() }))
const SELLER_ID = 'e1e1e1e1-0000-4000-8000-000000000001'
vi.mock('@/api/employees', () => ({
  useEmployees: () => ({ data: { data: [
    { id: 'e1e1e1e1-0000-4000-8000-000000000001', name: 'Anna Alt', isActive: true },
    { id: 'e2e2e2e2-0000-4000-8000-000000000002', name: 'Zora Zeller', isActive: true },
  ] } }),
}))
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const exportAgeRow = {
  id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2020, vin: '\t=HYPERLINK("https://bad")',
  plate: 'W-123AB', inventory_role: 'USED', stock_status: 'IN_STOCK',
  days_in_stock: 95, missing_stock_in_date: false,
  stock_in_date: '2026-07-01T00:00:00.000Z', age_bucket: '91_180',
  cost_basis: '12345.60', asking_price: '15000.00', asking_price_source: 'LISTING', calculated_profit: '181.07', location: 'Halle 1',
} as unknown as vehicleStockApi.VehicleStockAgeReportRow

const marginSale = {
  id: 'sale-1', sale_number: 'VS-1', vehicle_id: 'vehicle-1', buyer_name: 'Max Muster', make: 'Audi',
  model: 'A4', year: 2020, inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z',
  sale_price: '9500.00', cost_basis_snapshot: '10000.00', gross_margin_eur: '-500.00',
  gross_margin_percent: '-5.00', days_to_sell: 40, margin_taxed: true,
  seller_employee_id: 'e1e1e1e1-0000-4000-8000-000000000001', seller_name: 'Anna Alt',
} as unknown as vehicleStockApi.VehicleStockMarginReportRow

function mockMarginReport(rows: unknown[], totals: Record<string, unknown> = {}) {
  const count = rows.length
  vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
    data: {
      data: rows,
      meta: { total: count, page: 1, limit: 25, pageSize: 25, totalPages: count ? 1 : 0, pageCount: count ? 1 : 0 },
      totals: {
        count, gross_margin_total: '0.00', gross_margin_average: null,
        gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {}, ...totals,
      },
    },
    isLoading: false,
  } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
}

function renderPage() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><VehicleStockReportsPage /></MemoryRouter>
    </QueryClientProvider>,
  )
}

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>
}

function mockMarginRows(invoiceNumber: string | null) {
  vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
    data: {
      data: [{
        id: 'sale-1', sale_number: 'VS-1', vehicle_id: 'vehicle-1', invoice_id: 'inv-1', invoice_number: invoiceNumber,
        make: 'Peugeot', model: '3008', year: 2020, inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z',
        sale_price: '9500.00', cost_basis_snapshot: '10000.00', gross_margin_eur: '2985.00',
        gross_margin_percent: '5.00', days_to_sell: 40, margin_taxed: true,
      }],
      meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
      totals: {
        count: 1, gross_margin_total: '2985.00', gross_margin_average: '2985.00',
        gross_margin_known_count: 1, gross_margin_unknown_count: 0, by_inventory_role: {},
      },
    },
    isLoading: false,
  } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
}

function renderWithLocation() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/vehicle-stock/reports']}>
        <Routes><Route path="*" element={<><VehicleStockReportsPage /><LocationProbe /></>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('VehicleStockReportsPage', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [{
          id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2020, vin: '\t=HYPERLINK("https://bad")',
          plate: 'W-123AB', inventory_role: 'USED', stock_status: 'IN_STOCK',
          days_in_stock: 95, missing_stock_in_date: false,
          stock_in_date: '2026-07-01T00:00:00.000Z', age_bucket: '91_180',
          cost_basis: '12345.60', asking_price: '15000.00', asking_price_source: 'LISTING', calculated_profit: '181.07', location: 'Halle 1',
        }],
        meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        summary: {
          over_90_count: 1,
          over_90_cost_basis: '12345.60',
          page_calculated_profit_total: '181.07',
          bucket_counts: { '0_30': 3, '31_60': 2, '61_90': 1, '91_180': 4, over_180: 5, missing_date: 2 },
        },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
      data: {
        data: [],
        meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
        totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, by_inventory_role: {} },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
  })

  it('shows euro amounts with the German thousands separator on screen and keeps the CSV without one', async () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [{
          id: 'vehicle-2', make: 'BMW', model: '520d', year: 2022, vin: null, plate: null,
          inventory_role: 'USED', stock_status: 'IN_STOCK', days_in_stock: 120, missing_stock_in_date: false,
          stock_in_date: '2026-06-01T00:00:00.000Z', age_bucket: '91_180',
          cost_basis: '23500.00', asking_price: '1234567.80', asking_price_source: 'SALE_DRAFT', calculated_profit: '1000000.00', location: null,
        }],
        meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        summary: { over_90_count: 1, over_90_cost_basis: '23500.00', bucket_counts: {} },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({
      rows: [{ ...exportAgeRow, id: 'vehicle-2', vin: null, plate: null, cost_basis: '23500.00', asking_price: '1234567.80', calculated_profit: '1000000.00' }], capped: false,
    })
    renderPage()

    const table = within(screen.getByRole('table'))
    expect(table.getByText(/^€\s23\.500,00$/)).toBeInTheDocument()
    expect(table.getByText(/^€\s1\.234\.567,80$/)).toBeInTheDocument()
    expect(screen.queryByText(/23500,00/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
    await waitFor(async () => {
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      expect(await blob.text()).toContain(';23500,00;1234567,80;1000000,00;')
    })
  })

  it('WHEN the age report has totals THEN the header shows count, stock value, average days and over-90 share', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [],
        meta: { total: 9, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        summary: {
          over_90_count: 3, over_90_cost_basis: '53750.00', bucket_counts: {},
          totals: {
            count: 9, cost_basis: '148424.00', average_days_in_stock: 72.4,
            over_90_count: 3, over_90_cost_basis: '53750.00', over_90_share_percent: 33.3,
          },
        },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage()

    const totals = within(screen.getByLabelText('Kennzahlen Standzeit'))
    expect(totals.getByText('9')).toBeInTheDocument()
    expect(totals.getByText(/€\s148\.424,00/)).toBeInTheDocument()
    expect(totals.getByText('72 Tage')).toBeInTheDocument()
    expect(totals.getByText(/3 · €\s53\.750,00 · 33,3\s?%/)).toBeInTheDocument()
  })

  it('WHEN the age report failed to load THEN the header shows an em dash instead of 0', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage()

    const totals = within(screen.getByLabelText('Kennzahlen Standzeit'))
    expect(totals.getAllByText('—')).toHaveLength(4)
    expect(totals.queryByText('0')).not.toBeInTheDocument()
  })

  // Regression: the report grid was a hand-built raw <table>, with a text row as loading state.
  it('WHEN the reports page renders THEN no raw table remains and all rows are still shown', () => {
    const { container } = renderPage()

    const region = screen.getByRole('region', { name: 'Scrollbare Tabelle' })
    expect(container.querySelectorAll('table')).toHaveLength(1)
    expect(region.contains(container.querySelector('table'))).toBe(true)
    expect(within(region).getByText('Audi A4 (2020)')).toBeInTheDocument()
    expect(within(region).getByText('Halle 1')).toBeInTheDocument()
  })

  it('WHEN the report is loading THEN skeleton rows are shown', async () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    const { container } = renderPage()

    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(container.querySelectorAll('tbody .animate-pulse').length).toBeGreaterThan(0)
  })

  it('WHEN the report has no rows THEN the shared Empty is shown with the German text', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [], meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
        summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    const { container } = renderPage()

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent('Keine Fahrzeuge für diese Auswahl.')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText(/Seite 1 von/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Weiter' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter zurücksetzen' })).toBeInTheDocument()
  })

  it('AUT-1735: WHEN the margin report has no sales THEN the tab text and a reset action replace the table and paging', () => {
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
      data: { data: [], meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 }, totals: undefined },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))

    expect(screen.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toBeInTheDocument()
    expect(screen.queryByText('Keine Fahrzeuge für diese Auswahl.')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText(/Seite 1 von/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter zurücksetzen' })).toBeInTheDocument()
  })

  it('WHEN a vehicle has an asking price and calculated profit THEN both show with the price source as tooltip and the page sum', () => {
    renderPage()

    const table = within(screen.getByRole('table'))
    expect(table.getByText('Kalk. Rohertrag')).toBeInTheDocument()
    expect(table.getByText(/^€\s15\.000,00$/)).toHaveAttribute('title', 'Quelle: Inserat')
    expect(table.getByText(/^€\s181,07$/)).toBeInTheDocument()
    expect(screen.getByText(/Kalk\. Rohertrag \(Seite\): €\s181,07/)).toBeInTheDocument()
  })

  it('shows a missing amount as the dash', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: [{
          id: 'vehicle-3', make: 'Fiat', model: 'Panda', year: 2019, vin: null, plate: null,
          inventory_role: 'USED', stock_status: 'IN_STOCK', days_in_stock: 10, missing_stock_in_date: false,
          stock_in_date: '2026-10-01T00:00:00.000Z', age_bucket: '0_30',
          cost_basis: null, asking_price: null, asking_price_source: null, calculated_profit: null, location: null,
        }],
        meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage()

    const cells = within(screen.getByRole('table')).getAllByRole('cell')
    // The site column (all sites, no active site) is the 2nd cell, so Kostenbasis, Angebotspreis and Kalk. Rohertrag are the 8th to 10th.
    expect([cells[7], cells[8], cells[9]].map((cell) => cell.textContent)).toEqual(['—', '—', '—'])
  })

  it('exports the exact visible stock age rows as German semicolon CSV', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [exportAgeRow], capped: false })
    renderPage()
    expect(screen.getByText('Audi A4 (2020)')).toBeInTheDocument()
    expect(screen.getByText('W-123AB')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '0–30 Tage (3)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Über 180 Tage (5)' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(async () => {
      expect(triggerBlobDownload).toHaveBeenCalledTimes(1)
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      const csv = await blob.text()
      expect(csv).toContain('Marke;Modell;Baujahr')
      expect(csv).toContain('Status;Eingelagert am;Standzeit (Tage)')
      expect(csv).toContain('Angebotspreis (EUR);Kalk. Rohertrag (EUR);Stellplatz')
      expect(csv).toContain('Audi;A4;2020;"\'\t=HYPERLINK(""https://bad"")";W-123AB;Gebraucht;Auf Lager;01.07.2026;95;12345,60;15000,00;181,07;Halle 1')
    })
  })

  it('shows every margin percent with one fixed decimal, right-aligned, and names the base in the header', () => {
    mockMarginReport([
      { ...marginSale, id: 's-a', sale_number: 'VS-A', gross_margin_percent: '15.46' },
      { ...marginSale, id: 's-b', sale_number: 'VS-B', gross_margin_percent: '21.50' },
    ])
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    const table = within(screen.getByRole('table'))
    expect(table.getByText(/^15,5\s%$/)).toHaveClass('text-right')
    expect(table.getByText(/^21,5\s%$/)).toHaveClass('text-right')
    expect(table.getByRole('button', { name: 'Sortieren nach Rohertrag % v. Umsatz' })).toBeInTheDocument()
  })

  it('exports the exact visible invoiced margin rows as German semicolon CSV', async () => {
    mockMarginReport([marginSale], {
      gross_margin_total: '-500.00', gross_margin_average: '-500.00', gross_margin_known_count: 1,
    })
    vi.mocked(vehicleStockApi.fetchAllVehicleStockMarginRows).mockResolvedValue({
      rows: [marginSale, { ...marginSale, id: 'sale-2', sale_number: 'VS-2', margin_taxed: false }], capped: false,
    })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    expect(screen.getByText('VS-1')).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getByText('Käufer')).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getByText('Max Muster')).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getAllByText(/^-€\s500,00$/).length).toBeGreaterThanOrEqual(1)
    expect(within(screen.getByRole('table')).getAllByText(/^-5,0\s%$/).length).toBeGreaterThanOrEqual(1)
    expect(within(screen.getByRole('table')).getByText('Gebraucht')).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getByText('Differenzbesteuert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(async () => {
      expect(triggerBlobDownload).toHaveBeenCalledTimes(1)
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      const csv = await blob.text()
      expect(csv).toContain('Belegdatum;Verkaufsnummer;Marke')
      expect(csv).toContain('Standzeit bis Verkauf (Tage);Besteuerung')
      expect(csv).toMatch(/VS-2;.*;40;Regelbesteuert/)
      expect(csv).toContain('5.10.2026;VS-1;Audi;A4;2020;Anna Alt;Gebraucht;9500,00;10000,00;-500,00;-5,00;40;Differenzbesteuert')
    })
  })

  it('AUT-1737: margin rows show the seller and totals are grouped per seller', () => {
    mockMarginReport([marginSale], {
      by_seller: [
        { seller_employee_id: SELLER_ID, seller_name: 'Anna Alt', count: 1, gross_margin_known_count: 1, gross_margin_total: '-500.00', sale_price_total: '9500.00' },
        { seller_employee_id: null, seller_name: null, count: 2, gross_margin_known_count: 2, gross_margin_total: '900.00', sale_price_total: '20000.00' },
      ],
    })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    expect(within(screen.getByRole('table')).getByText('Verkäufer')).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getByText('Anna Alt')).toBeInTheDocument()
    const totals = within(screen.getByTestId('margin-seller-totals'))
    expect(totals.getByText('Anna Alt')).toBeInTheDocument()
    expect(totals.getByText('Kein Verkäufer')).toBeInTheDocument()
    expect(totals.getByText(/2 Verkäufe/)).toBeInTheDocument()
  })

  it('AUT-1737: choosing a seller filters the margin report by that employee', () => {
    mockMarginReport([marginSale])
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Verkäufer' }), { target: { value: SELLER_ID } })
    const calls = vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mock.calls
    expect(calls[calls.length - 1]![0]).toMatchObject({ sellerEmployeeId: SELLER_ID, page: 1 })
  })

  it('shows New, Demo and Unknown roles per margin row and in the CSV', async () => {
    const row = (id: string, role: 'NEW' | 'DEMO' | null) => ({
      id, sale_number: id, vehicle_id: `v-${id}`, buyer_name: 'Max Muster', make: 'Audi', model: 'A4', year: 2024,
      inventory_role: role, invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9500.00',
      cost_basis_snapshot: '9000.00', gross_margin_eur: '500.00', gross_margin_percent: '5.26',
      days_to_sell: 10, margin_taxed: true, invoice_id: `inv-${id}`, invoice_number: null, site_id: null,
      seller_employee_id: null, seller_name: null, credit_note_id: null, credit_note_number: null,
    })
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
      data: {
        data: [row('VS-N', 'NEW'), row('VS-D', 'DEMO'), row('VS-U', null)],
        meta: { total: 3, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        totals: {
          count: 3, gross_margin_total: '1500.00', gross_margin_average: '500.00',
          gross_margin_known_count: 3, gross_margin_unknown_count: 0, by_inventory_role: {},
        },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
    vi.mocked(vehicleStockApi.fetchAllVehicleStockMarginRows).mockResolvedValue({
      rows: [row('VS-N', 'NEW'), row('VS-D', 'DEMO'), row('VS-U', null)], capped: false,
    })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    const table = within(screen.getByRole('table'))
    expect(table.getByText('Neu')).toBeInTheDocument()
    expect(table.getByText('Vorführwagen')).toBeInTheDocument()
    expect(table.getByText('Unbekannt')).toBeInTheDocument()
    expect(table.queryByText('Gebraucht')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(async () => {
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      const csv = await blob.text()
      expect(csv).toContain('VS-N;Audi;A4;2024;;Neu;')
      expect(csv).toContain('VS-D;Audi;A4;2024;;Vorführwagen;')
      expect(csv).toContain('VS-U;Audi;A4;2024;;Unbekannt;')
    })
  })

  it('shows how many sales have a known cost basis in margin totals', () => {
    mockMarginReport([], {
      count: 2, gross_margin_total: '1666.67', gross_margin_average: '1666.67',
      gross_margin_known_count: 1, gross_margin_unknown_count: 1,
    })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    expect(screen.getByText('Rohertrag gesamt (1/2 bekannt)')).toBeInTheDocument()
  })

  function mockMarginTotals(totals: Record<string, unknown>) {
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
      data: {
        data: [],
        meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        totals: { gross_margin_unknown_count: 0, by_inventory_role: {}, ...totals },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    return screen.getByTestId('margin-totals')
  }

  it('shows net revenue, average margin percent and days to sell from totals', () => {
    const totals = mockMarginTotals({
      count: 4, gross_margin_total: '16568.33', gross_margin_average: '4142.08',
      gross_margin_percent_average: '18.85', sale_price_total: '87886.33', days_to_sell_average: '332.00',
      gross_margin_known_count: 4,
    })
    expect(totals).toHaveTextContent('Nettoumsatz')
    expect(totals).toHaveTextContent(/87\.886,33/)
    expect(totals).toHaveTextContent('Rohertrag Ø %')
    expect(totals).toHaveTextContent(/18,9\s?%/)
    expect(totals).toHaveTextContent('Ø Standzeit bis Verkauf')
    expect(totals).toHaveTextContent('332 Tage')
  })

  it('shows dashes for missing average percent and days to sell', () => {
    const totals = mockMarginTotals({
      count: 0, gross_margin_total: '0.00', gross_margin_average: null,
      gross_margin_percent_average: null, sale_price_total: '0.00', days_to_sell_average: null,
      gross_margin_known_count: 0,
    })
    expect(totals).toHaveTextContent('Ø Standzeit bis Verkauf—')
  })

  it('AUT-1738: quick filter before disjoint classes, classes plus "Datum fehlt" sum to "Alle"', () => {
    renderPage()
    const labels = screen.getAllByRole('button').map((button) => button.textContent ?? '')
    const start = labels.findIndex((label) => label.startsWith('Alle ('))
    expect(labels.slice(start, start + 8)).toEqual([
      'Alle (17)', 'Langsteher > 90 Tage (1)', '0–30 Tage (3)', '31–60 Tage (2)', '61–90 Tage (1)',
      '91–180 Tage (4)', 'Über 180 Tage (5)', 'Datum fehlt (2)',
    ])
  })

  it('AUT-1716: age tab shows an error with retry and dashes instead of zeros when loading fails', () => {
    const refetch = vi.fn()
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: undefined, isLoading: false, isError: true, error: new Error('boom'), refetch,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    renderPage()

    expect(screen.getByRole('alert')).toHaveTextContent('Bericht konnte nicht geladen werden')
    expect(screen.getByRole('button', { name: /Langsteher > 90 Tage \(—\)/ })).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: 'Kennzahlen Standzeit' })).getAllByText('—').length).toBeGreaterThanOrEqual(4)
    expect(screen.getByText('Seite 1 von —')).toBeInTheDocument()
    expect(screen.queryByText('Keine Fahrzeuge für diese Auswahl.')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText(/\(0\)/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('AUT-1716: margin tab shows an error with retry and dashes instead of zeros when loading fails', () => {
    const refetch = vi.fn()
    vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
      data: undefined, isLoading: false, isError: true, error: new Error('boom'), refetch,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Bericht konnte nicht geladen werden')
    expect(screen.getByText('Rohertrag gesamt (—/— bekannt)')).toBeInTheDocument()
    expect(screen.queryByText('€ 0,00')).not.toBeInTheDocument()
    expect(screen.queryByText('Keine Fahrzeuge für diese Auswahl.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('age rows link the vehicle and open it on row click', () => {
    renderWithLocation()
    const link = within(screen.getByRole('table')).getByRole('link', { name: 'Audi A4 (2020)' })
    expect(link).toHaveAttribute('href', '/vehicle-stock/vehicle-1')

    fireEvent.click(screen.getAllByRole('cell')[1])
    expect(screen.getByTestId('location')).toHaveTextContent('/vehicle-stock/vehicle-1')
  })

  it('margin rows link sale, vehicle and invoice and open the sale on row click', () => {
    mockMarginRows('RE-2026-0001')
    renderWithLocation()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    const table = within(screen.getByRole('table'))
    expect(table.getByRole('link', { name: 'VS-1' })).toHaveAttribute('href', '/vehicle-stock/sales/sale-1')
    expect(table.getByRole('link', { name: 'Peugeot 3008 (2020)' })).toHaveAttribute('href', '/vehicle-stock/vehicle-1')
    expect(table.getByRole('link', { name: 'RE-2026-0001' })).toHaveAttribute('href', '/sales/invoices/inv-1')

    fireEvent.click(table.getByText('2.985,00', { exact: false }))
    expect(screen.getByTestId('location')).toHaveTextContent('/vehicle-stock/sales/sale-1')
  })

  it('a link click goes to its own target, not the sale', () => {
    mockMarginRows('RE-2026-0001')
    renderWithLocation()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    fireEvent.click(within(screen.getByRole('table')).getByRole('link', { name: 'RE-2026-0001' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/sales/invoices/inv-1')
  })

  const creditRow = {
    ...marginSale, invoice_id: 'inv-1', invoice_number: 'RE-1', credit_note_id: 'cn-1', credit_note_number: 'CN-1',
    invoice_date: '2026-12-20T00:00:00.000Z', sale_price: '-9500.00', cost_basis_snapshot: '-10000.00',
    gross_margin_eur: '500.00', gross_margin_percent: null, days_to_sell: null,
  }

  it('AUT-3607: a credit note row links to the credit note and shows negative proceeds', () => {
    mockMarginReport([creditRow], { count: -1, sale_price_total: '-9500.00' })
    renderWithLocation()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    const table = within(screen.getByRole('table'))
    expect(table.getByText(/^-€\s9\.500,00$/)).toBeInTheDocument()
    const link = table.getByRole('link', { name: 'Gutschrift CN-1 zu RE-1' })
    expect(link).toHaveAttribute('href', '/finance/credit-notes/cn-1')
    fireEvent.click(table.getByText('Differenzbesteuert').closest('tr')!)
    expect(screen.getByTestId('location')).toHaveTextContent('/finance/credit-notes/cn-1')
  })

  it('AUT-3607: the margin CSV carries the minus row with its credit note', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockMarginRows).mockResolvedValue({ rows: [creditRow], capped: false })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(async () => {
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      const csv = await blob.text()
      expect(csv).toContain('Besteuerung;Gutschrift')
      expect(csv).toContain('-9500,00;-10000,00;500,00;;;Differenzbesteuert;Gutschrift CN-1 zu RE-1')
    })
  })

  it('shows a dash instead of an invoice link when the invoice has no number', () => {
    mockMarginRows(null)
    renderWithLocation()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    const table = within(screen.getByRole('table'))
    expect(table.queryByRole('link', { name: /RE-/ })).not.toBeInTheDocument()
    const saleRow = table.getByRole('link', { name: 'VS-1' }).closest('tr')!
    // Cells: Belegdatum, Standort (all sites), Verkaufsnummer, Käufer, Verkäufer, Fahrzeug, Rechnungsnummer.
    expect(within(saleRow).getAllByRole('cell')[6]).toHaveTextContent('—')
    expect(table.getByRole('link', { name: 'VS-1' })).toBeInTheDocument()
  })

  it('WHEN 30 vehicles span two pages THEN the age CSV has 30 data rows and the filters are passed on', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ ...exportAgeRow, id: `v-${i}`, plate: `W-${i}` }))
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows, capped: false, costBasisTotal: '370368.00' })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(async () => {
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      const lines = (await blob.text()).split('\r\n').filter((line) => line.length > 0)
      // Header, 30 cars and the report's stock value.
      expect(lines).toHaveLength(32)
      expect(lines.at(-1)).toContain(';370368,00;')
    })
    expect(vehicleStockApi.fetchAllVehicleStockAgeRows).toHaveBeenCalledWith({ siteId: 'ALL' }, 2000)
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('WHEN the margin report has two pages THEN the margin CSV has every sale of the period', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockMarginRows).mockResolvedValue({
      rows: Array.from({ length: 30 }, (_, i) => ({ ...marginSale, id: `s-${i}`, sale_number: `VS-${i}` })), capped: false,
    })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Rohertrag' }))
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(async () => {
      const [blob] = vi.mocked(triggerBlobDownload).mock.calls[0]!
      expect((await blob.text()).split('\r\n').filter((line) => line.length > 0)).toHaveLength(31)
    })
    expect(vehicleStockApi.fetchAllVehicleStockMarginRows).toHaveBeenCalledWith(
      { from: expect.stringMatching(/^\d{4}-01-01$/), to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), siteId: 'ALL' }, 2000,
    )
  })

  it('WHEN the export is capped THEN a limit notice is shown', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [exportAgeRow], capped: true, costBasisTotal: '999999.00' })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('Export auf 2.000 Zeilen begrenzt – Filter eingrenzen'))
    expect(triggerBlobDownload).toHaveBeenCalledTimes(1)
    // The file does not list every car, so its total row states no stock value.
    expect(await vi.mocked(triggerBlobDownload).mock.calls[0]![0].text()).not.toContain('999999,00')
  })

  it('WHEN loading the export fails THEN an error is shown and no file is written', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockRejectedValue(new Error('boom'))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('CSV-Export fehlgeschlagen. Bitte erneut versuchen.'))
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })
})

describe('VehicleStockReportsPage Stichtag (AUT-3608)', () => {
  const report = () => ({
    data: {
      data: [exportAgeRow],
      meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
      summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {}, page_calculated_profit_total: '0.00' },
    },
    isLoading: false,
  }) as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>
  const lastQuery = () => vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mock.lastCall!

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 2, 12) })
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue(report())
    mockMarginReport([])
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  const renderAt = (url: string) => render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}><VehicleStockReportsPage /></MemoryRouter>
    </QueryClientProvider>,
  )

  it('is today by default and asks the API without a date', () => {
    renderAt('/vehicle-stock/reports')
    expect(screen.getByRole('textbox', { name: 'Stichtag' })).toHaveValue('02.01.2027')
    expect(screen.getByText('Stichtag: 02.01.2027')).toBeInTheDocument()
    expect(lastQuery()[0]).not.toHaveProperty('asOf')
  })

  it('takes the last year end and the last month end from the two buttons', () => {
    renderAt('/vehicle-stock/reports')
    fireEvent.click(screen.getByRole('button', { name: 'Letztes Jahresende' }))
    expect(screen.getByText('Stichtag: 31.12.2026')).toBeInTheDocument()
    expect(lastQuery()[0]).toMatchObject({ asOf: '2026-12-31', page: 1 })
    expect(screen.queryByText(/Kalk. Rohertrag \(Seite\)/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Letztes Monatsende' }))
    expect(lastQuery()[0]).toMatchObject({ asOf: '2026-12-31' })
  })

  it('names the Stichtag in the CSV file and its total row', async () => {
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [exportAgeRow], capped: false })
    renderAt('/vehicle-stock/reports?as_of=2026-12-31')
    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    const [blob, filename] = vi.mocked(triggerBlobDownload).mock.calls[0]!
    expect(filename).toBe('fahrzeugbestand-standzeit-2026-12-31.csv')
    expect(await blob.text()).toContain('Summe zum 31.12.2026;')
    expect(vehicleStockApi.fetchAllVehicleStockAgeRows).toHaveBeenCalledWith({ siteId: 'ALL', asOf: '2026-12-31' }, 2000)
  })

  it('refuses a Stichtag in the future: message, no report and no export', () => {
    renderAt('/vehicle-stock/reports?as_of=2027-01-03')
    expect(screen.getByRole('alert')).toHaveTextContent('Stichtag liegt in der Zukunft')
    expect(lastQuery()[1]).toEqual({ enabled: false })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /CSV exportieren/i })).toBeDisabled()
  })
})

describe('VehicleStockReportsPage missing cost basis (AUT-3620)', () => {
  const innerWidth = window.innerWidth
  afterEach(() => {
    cleanup()
    window.innerWidth = innerWidth
    accessRole.current = 'ADMIN'
  })

  // Asking price and profit are set, so a dash can only come from the cost basis.
  const row = { ...exportAgeRow, vin: 'VIN-1' }
  const unrecorded = { ...row, id: 'no-cost', make: 'Skoda', cost_basis: null }
  const free = { ...row, id: 'free', make: 'Seat', cost_basis: '0.00' }

  function mockAge(missing: number | undefined, rows: unknown[] = [unrecorded, free]) {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: {
        data: rows,
        meta: { total: 25, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        summary: {
          bucket_counts: {},
          totals: { count: 25, cost_basis: '1000.00', missing_cost_count: missing, average_days_in_stock: null, over_90_count: 0 },
        },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
  }

  const lastFilters = () => vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mock.calls.at(-1)![0]

  beforeEach(() => {
    vi.clearAllMocks()
    mockMarginReport([])
  })

  it('shows an em dash for a missing cost basis and € 0,00 for a recorded 0 in the table', () => {
    mockAge(1)
    renderPage()

    const [, missingRow, freeRow] = within(screen.getByRole('table')).getAllByRole('row')
    const headers = within(screen.getByRole('table')).getAllByRole('columnheader')
    const cost = headers.findIndex((header) => header.textContent?.includes('Kostenbasis'))
    expect(within(missingRow).getAllByRole('cell')[cost]).toHaveTextContent(/^—$/)
    expect(within(freeRow).getAllByRole('cell')[cost]).toHaveTextContent(/^€\s0,00$/)
  })

  it('shows an em dash for a missing cost basis and € 0,00 for a recorded 0 on the phone card', () => {
    window.innerWidth = 375
    mockAge(1)
    renderPage()

    const card = (name: RegExp) => screen.getByRole('button', { name })
    expect(card(/^Skoda/)).toHaveTextContent('—')
    expect(card(/^Skoda/)).not.toHaveTextContent(/€\s0,00/)
    expect(card(/^Seat/)).toHaveTextContent(/€\s0,00/)
  })

  it('leaves the CSV cost field empty for a missing cost basis and writes 0,00 for a recorded 0', async () => {
    mockAge(1)
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [unrecorded, free], capped: false })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    const lines = (await vi.mocked(triggerBlobDownload).mock.calls[0]![0].text()).split(/\r?\n/)
    expect(lines[1].split(';')[9]).toBe('')
    expect(lines[2].split(';')[9]).toBe('0,00')
  })

  it('writes the report stock value into the CSV total row, later costs of a car without a price included', async () => {
    mockAge(1)
    // The car without a price has 500.00 of later costs: only the report total holds them.
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({
      rows: [unrecorded, { ...row, cost_basis: '9000.00' }], capped: false, costBasisTotal: '9500.00',
    })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    const lines = (await vi.mocked(triggerBlobDownload).mock.calls[0]![0].text()).split(/\r?\n/)
    expect(lines[3].split(';')[9]).toBe('9500,00')
  })

  it('shows the hint with the count, filters to those cars on click and clears the filter again', async () => {
    mockAge(1)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '1 von 25 Autos ohne Einstandswert' }))
    await waitFor(() => expect(lastFilters()).toMatchObject({ missing_cost: 'true', page: 1 }))
    fireEvent.click(screen.getByRole('button', { name: 'Alle Autos zeigen' }))
    await waitFor(() => expect(lastFilters()).not.toHaveProperty('missing_cost'))
  })

  it('shows no hint when every car has a cost basis', () => {
    mockAge(0, [free])
    renderPage()

    expect(screen.queryByRole('button', { name: /ohne Einstandswert/ })).not.toBeInTheDocument()
  })

  it('shows no hint without the cost right', () => {
    accessRole.current = 'SALES'
    mockAge(undefined)
    renderPage()

    expect(screen.queryByRole('button', { name: /ohne Einstandswert|Alle Autos zeigen/ })).not.toBeInTheDocument()
  })
})
