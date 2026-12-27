import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { InventoryValueReport } from '@/api/inventory-value'
import { downloadCsv } from '@/lib/csv'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import deCommon from '../../../../../locales/de/common.json'
import deInventory from '../../../../../locales/de/inventory.json'
import InventoryValuePage from './InventoryValuePage'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))

const t = deInventory.value

const REPORT: InventoryValueReport = {
  date: '2026-03-10',
  today: '2026-03-10',
  legalEntityId: '11111111-1111-4111-8111-111111111111',
  siteId: null,
  legalEntities: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Muster GmbH' }],
  sites: [],
  rows: [
    { itemId: 'a', sku: 'OF-1', name: 'Ölfilter', unit: 'pcs', quantity: '1200', averageUnitCost: '2.5000', value: '3000.00', stockQuantity: '1200' },
    { itemId: 'b', sku: 'LF-2', name: 'Luftfilter', unit: 'pcs', quantity: '3', averageUnitCost: null, value: null, stockQuantity: '3' },
  ],
  totalValue: '3000.00',
  unvaluedCount: 1,
  lateCountDifferences: null,
  totalValueWithLate: '3000.00',
}

function answer(body: unknown, status = 200) {
  vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify(body), { status }))
}

function renderPage(url = '/inventory-value') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path='/inventory-value'
            element={
              <RequirePermission anyOf={['stock.valuation.read']}>
                <InventoryValuePage />
              </RequirePermission>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InventoryValuePage', () => {
  beforeEach(async () => {
    session.role = 'ACCOUNTING'
    await i18n.changeLanguage('de')
    await ensureNamespaceLoaded('inventory')
    answer(REPORT)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN accounting opens the report THEN articles with quantity, average price, value and the sum are listed', async () => {
    renderPage()

    expect(await screen.findByTestId('inventory-value-total')).toHaveTextContent('3.000,00')
    expect(screen.getByText('Ölfilter')).toBeInTheDocument()
    expect(screen.getByText('1.200')).toBeInTheDocument()
    expect(screen.getByText(t.noPrice)).toBeInTheDocument()
    expect(screen.queryByTestId('inventory-value-late')).not.toBeInTheDocument()
  })

  it('WHEN a count was posted later THEN it is its own line with the sum without and with it', async () => {
    answer({ ...REPORT, lateCountDifferences: { quantity: '-2', value: '-5.00', unvaluedCount: 0 }, totalValueWithLate: '2995.00' })
    renderPage()

    expect(await screen.findByTestId('inventory-value-late')).toHaveTextContent(t.late)
    expect(screen.getByTestId('inventory-value-late')).toHaveTextContent('-2')
    expect(screen.getByTestId('inventory-value-total')).toHaveTextContent('3.000,00')
    expect(screen.getByTestId('inventory-value-total-late')).toHaveTextContent('2.995,00')
  })

  it('WHEN the CSV is exported THEN it holds plain numbers and the sums', async () => {
    answer({ ...REPORT, lateCountDifferences: { quantity: '-2', value: '-5.00', unvaluedCount: 0 }, totalValueWithLate: '2995.00' })
    renderPage()
    await screen.findByTestId('inventory-value-total')

    fireEvent.click(screen.getByRole('button', { name: t.export }))

    const [csv, fileName] = vi.mocked(downloadCsv).mock.calls[0]
    expect(fileName).toBe('lagerwert-2026-03-10.csv')
    expect(csv.split('\r\n')).toEqual([
      'Artikelnummer;Artikel;Einheit;Menge;Ø-Preis;Wert;Bestand laut Buchungen',
      'OF-1;Ölfilter;pcs;1200;2,5000;3000,00;1200',
      'LF-2;Luftfilter;pcs;3;;;3',
      `;${t.totalWithoutLate};;;;3000,00;`,
      `;${t.late};;-2;;-5,00;`,
      `;${t.totalWithLate};;;;2995,00;`,
    ])
  })

  it('WHEN a Stichtag is in the URL THEN it is requested', async () => {
    renderPage('/inventory-value?date=2025-12-31')

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/inventory-value?date=2025-12-31', expect.anything()))
  })

  it('WHEN the Stichtag is in the future THEN the page says why and lists nothing', async () => {
    renderPage('/inventory-value?date=2999-12-31')

    expect(await screen.findByRole('alert')).toHaveTextContent(t.futureDate)
    expect(screen.queryByTestId('inventory-value-total')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.export })).not.toBeInTheDocument()
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/inventory-value', expect.anything())
    expect(fetchWithAuth).not.toHaveBeenCalledWith(expect.stringContaining('2999'), expect.anything())
  })

  it('WHEN there are more than 100 articles THEN the rest is loaded on request', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({ ...REPORT.rows[0], itemId: `item-${index}`, name: `Teil ${index}` }))
    answer({ ...REPORT, rows })
    renderPage()

    expect(await screen.findByText('Teil 99')).toBeInTheDocument()
    expect(screen.queryByText('Teil 100')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.infinite.loadMore }))

    expect(screen.getByText('Teil 100')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCommon.dataTable.infinite.loadMore })).not.toBeInTheDocument()
  })

  it('WHEN there is no stock THEN an empty state is shown without an export', async () => {
    answer({ ...REPORT, rows: [], totalValue: '0.00', totalValueWithLate: '0.00', unvaluedCount: 0 })
    renderPage()

    expect(await screen.findByText(t.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.export })).not.toBeInTheDocument()
  })

  it('WHEN loading fails THEN an error is shown', async () => {
    answer({}, 500)
    renderPage()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it.each(['SALES', 'TECH'] as const)('WHEN %s opens the page THEN no report is requested', (role) => {
    session.role = role
    renderPage()

    expect(screen.queryByText(t.title)).not.toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
