import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { i18n } from '@/lib/i18n'
import { triggerBlobDownload } from '@/lib/download'
import VehicleStockReportsPage from './VehicleStockReportsPage'

/** AUT-3623: a business with two companies, each with its own balance sheet. */
const mySites = vi.hoisted(() => ({ data: [] as Record<string, string>[] }))

vi.mock('@/api/vehicle-stock')
vi.mock('@/api/sites', () => ({ useMySites: () => mySites }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN'), useRetryAccess: vi.fn() }))
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: { data: [] } }) }))
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

const TWO_COMPANIES = [
  { id: 's-w', name: 'Wien', legalEntityId: 'a', legalEntityName: 'Auto Wien GmbH' },
  { id: 's-l', name: 'Linz', legalEntityId: 'a', legalEntityName: 'Auto Wien GmbH' },
  { id: 's-g', name: 'Graz', legalEntityId: 'b', legalEntityName: 'Auto Graz GmbH' },
]
const ONE_COMPANY = TWO_COMPANIES.slice(0, 2)

const ageRow = {
  id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2020, vin: null, plate: null, inventory_role: 'USED',
  stock_status: 'IN_STOCK', days_in_stock: 5, missing_stock_in_date: false, stock_in_date: null, age_bucket: '0_30',
  cost_basis: '7000.00', asking_price: null, asking_price_source: null, calculated_profit: null, location: null, site_id: 's-g',
}
const marginRow = {
  id: 'sale-1', sale_number: 'VS-1', vehicle_id: 'vehicle-1', buyer_name: 'Max Muster', make: 'Audi', model: 'A4', year: 2020,
  inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9500.00', cost_basis_snapshot: '8000.00',
  gross_margin_eur: '1500.00', gross_margin_percent: '15.79', days_to_sell: 4, margin_taxed: true, site_id: 's-g',
}

const ageCompanies = [
  { legal_entity_id: 'b', name: 'Auto Graz GmbH', count: 1, cost_basis: '7000.00', over_90_count: 0, over_90_cost_basis: '0.00' },
  { legal_entity_id: 'a', name: 'Auto Wien GmbH', count: 2, cost_basis: '15000.00', over_90_count: 1, over_90_cost_basis: '5000.00' },
]
const marginCompanies = [
  { legal_entity_id: 'b', name: 'Auto Graz GmbH', count: 1, gross_margin_known_count: 1, gross_margin_total: '1500.00', sale_price_total: '9500.00', cost_basis_total: '8000.00' },
  { legal_entity_id: 'a', name: 'Auto Wien GmbH', count: 2, gross_margin_known_count: 2, gross_margin_total: '2500.00', sale_price_total: '22500.00', cost_basis_total: '20000.00' },
]

function mockReports({ several }: { several: boolean }) {
  const meta = { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 }
  vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
    data: {
      data: [ageRow], meta,
      summary: { over_90_count: 1, over_90_cost_basis: '5000.00', page_calculated_profit_total: '0.00', bucket_counts: {}, ...(several ? { by_company: ageCompanies } : {}) },
    },
    isLoading: false,
  } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
  vi.mocked(vehicleStockApi.useVehicleStockMarginReport).mockReturnValue({
    data: {
      data: [marginRow], meta,
      totals: { count: 3, gross_margin_total: '4000.00', gross_margin_average: null, gross_margin_known_count: 3, by_inventory_role: {}, ...(several ? { by_company: marginCompanies } : {}) },
    },
    isLoading: false,
  } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockMarginReport>)
}

function renderPage(tab: 'age' | 'margin' = 'age') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/vehicle-stock/reports?tab=${tab}`]}><VehicleStockReportsPage /></MemoryRouter>
    </QueryClientProvider>,
  )
}

const companyLines = () => within(screen.getByRole('list', { name: 'Summen je Firma' })).getAllByRole('listitem')

function chooseScope(option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Standort' }))
  fireEvent.click(screen.getByRole('option', { name: option }))
}

async function exportedCsv() {
  fireEvent.click(screen.getByRole('button', { name: /CSV exportieren/i }))
  await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
  return vi.mocked(triggerBlobDownload).mock.calls[0]![0].text()
}

describe('VehicleStockReportsPage with two companies (AUT-3623)', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    mySites.data = TWO_COMPANIES
    mockReports({ several: true })
  })

  it('WHEN all my sites are shown THEN the stock tab has one line per company under the total', () => {
    renderPage()
    chooseScope('Alle meine Standorte')

    const [graz, wien] = companyLines()
    expect(graz).toHaveTextContent(/Auto Graz GmbH.*Fahrzeuge: 1.*Bestandswert: €\s7\.000,00.*Über 90 Tage: 0/)
    expect(wien).toHaveTextContent(/Auto Wien GmbH.*Fahrzeuge: 2.*Bestandswert: €\s15\.000,00.*Über 90 Tage: 1/)
  })

  it('WHEN all my sites are shown THEN the margin tab has one line per company under the total', () => {
    renderPage('margin')

    const [graz, wien] = companyLines()
    expect(graz).toHaveTextContent(/Auto Graz GmbH.*€\s9\.500,00.*€\s8\.000,00.*€\s1\.500,00/)
    expect(wien).toHaveTextContent(/Auto Wien GmbH.*€\s22\.500,00.*€\s20\.000,00.*€\s2\.500,00/)
  })

  it('WHEN a company is chosen THEN both reports are asked for all its sites', () => {
    renderPage()
    chooseScope('Alle Standorte von Auto Wien GmbH')

    expect(screen.getByTestId('reports-site-scope')).toHaveTextContent('Firma: Auto Wien GmbH')
    expect(vehicleStockApi.useVehicleStockAgeReport).toHaveBeenLastCalledWith(expect.objectContaining({ siteId: 'ALL', legalEntityId: 'a' }), { enabled: true })
    expect(vehicleStockApi.useVehicleStockMarginReport).toHaveBeenLastCalledWith(expect.objectContaining({ siteId: 'ALL', legalEntityId: 'a' }), expect.anything())
  })

  it('WHEN the business has one company THEN there is no company choice, total or CSV column', async () => {
    mySites.data = ONE_COMPANY
    mockReports({ several: false })
    vi.mocked(vehicleStockApi.fetchAllVehicleStockAgeRows).mockResolvedValue({ rows: [ageRow] as unknown as vehicleStockApi.VehicleStockAgeReportRow[], capped: false })
    renderPage()

    fireEvent.click(screen.getByRole('combobox', { name: 'Standort' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Alle meine Standorte', 'Wien', 'Linz'])
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    expect(screen.queryByRole('list', { name: 'Summen je Firma' })).toBeNull()
    expect(await exportedCsv()).not.toContain('Firma')
  })

  it.each([
    ['age', 'Stellplatz;Firma', 'fetchAllVehicleStockAgeRows', ageRow],
    ['margin', 'Gutschrift;Firma', 'fetchAllVehicleStockMarginRows', marginRow],
  ] as const)('WHEN the %s CSV is exported with several companies THEN it has the column Firma', async (tab, header, fetch, row) => {
    vi.mocked(vehicleStockApi[fetch]).mockResolvedValue({ rows: [{ ...row, company_name: 'Auto Graz GmbH' }] as never, capped: false })
    renderPage(tab)

    const csv = await exportedCsv()
    expect(csv).toContain(header)
    // The age CSV ends with its total row, so the last car is the line before it.
    expect(csv.trimEnd().split('\n').at(tab === 'age' ? -2 : -1)?.trimEnd()).toMatch(/;Auto Graz GmbH$/)
  })

  it('WHEN the language is English THEN the company texts are English', async () => {
    await i18n.changeLanguage('en')
    try {
      renderPage()
      fireEvent.click(await screen.findByRole('combobox', { name: 'Site' }))
      expect(screen.getByRole('option', { name: 'All sites of Auto Wien GmbH' })).toBeInTheDocument()
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
      expect(screen.getByRole('list', { name: 'Totals per company' })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('de')
    }
  })
})
