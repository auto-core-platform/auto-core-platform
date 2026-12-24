import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { downloadCsv } from '@/lib/csv'
import { i18n } from '@/lib/i18n'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { REVENUE_STATEMENT } from '../../../e2e/utils/revenue-mock'
import RevenuePage from './RevenuePage'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole, sites: [] as { id: string; name: string }[] }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role), useRetryAccess: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: session.sites }) }))

const t = deFinance.revenue

const EMPTY = {
  ...REVENUE_STATEMENT,
  totals: { net: '0.00', vat: '0.00', gross: '0.00' },
  by_revenue_group: [],
  documents: [],
}

function respond(body: unknown, status = 200) {
  vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })))
}

function renderPage(initial = '/finance/revenue') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[initial]}>
        <RequirePermission anyOf={['finance.revenue_report.read']}>
          <RevenuePage />
        </RequirePermission>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const list = (name: string) => screen.findByRole('list', { name })
const requestedUrls = () => vi.mocked(fetchWithAuth).mock.calls.map((call) => String(call[0]))

beforeEach(async () => {
  await i18n.changeLanguage('de')
  session.role = 'ACCOUNTING'
  session.sites = []
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(downloadCsv).mockReset()
  respond(REVENUE_STATEMENT)
})

afterEach(cleanup)

describe('RevenuePage (AUT-4415)', () => {
  it('asks for today by leaving the period to the server and shows it in the date fields', async () => {
    renderPage()
    await list(t.totals)
    expect(requestedUrls()).toEqual(['/api/finance/revenue-report'])
    expect(screen.getByRole('textbox', { name: t.from })).toHaveValue('01.12.2026')
    expect(screen.getByRole('textbox', { name: t.to })).toHaveValue('01.12.2026')
  })

  it('shows net, VAT and gross with credit notes apart, the split by area and the documents with their sum', async () => {
    renderPage()
    const totals = await list(t.totals)
    expect(totals).toHaveTextContent(t.credited)
    expect(totals).toHaveTextContent(/-€\s12,00/)
    expect(totals).toHaveTextContent(/10\.140,00.*2\.028,00.*12\.168,00/)
    const bySource = await list(t.bySource)
    for (const label of Object.values(t.source)) expect(bySource).toHaveTextContent(label)
    expect(await list(t.byGroup)).toHaveTextContent(t.noGroup)
    const documents = await list(t.documents)
    expect(within(documents).getByRole('link', { name: 'RE-2026-0002' })).toHaveAttribute('href', '/sales/invoices/rev-car')
    expect(within(documents).getByRole('link', { name: 'GS-2026-0001' })).toHaveAttribute('href', '/finance/credit-notes/rev-cn')
    expect(within(documents).getAllByRole('listitem').at(-1)).toHaveTextContent(/Summe \(4\).*12\.168,00/)
  })

  it('requests the period and site of the URL', async () => {
    renderPage('/finance/revenue?from=2026-11-01&to=2026-11-30&siteId=site-2')
    await list(t.totals)
    expect(requestedUrls()).toEqual(['/api/finance/revenue-report?from=2026-11-01&to=2026-11-30&site_id=site-2'])
  })

  it('offers a site filter only with more than one site', async () => {
    renderPage()
    await list(t.totals)
    expect(screen.queryByRole('combobox', { name: t.site })).not.toBeInTheDocument()
    cleanup()
    session.sites = [
      { id: 'site-1', name: 'Wien' },
      { id: 'site-2', name: 'Graz' },
    ]
    renderPage()
    await list(t.totals)
    expect(screen.getByRole('combobox', { name: t.site })).toHaveTextContent('Wien')
  })

  it('exports the documents as CSV with ISO dates and summable amounts', async () => {
    renderPage()
    await list(t.totals)
    fireEvent.click(screen.getByRole('button', { name: t.export }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [content, fileName] = vi.mocked(downloadCsv).mock.calls[0]
    expect(fileName).toBe('umsatz-2026-12-01_2026-12-01.csv')
    expect(content.split('\r\n')).toEqual([
      'Datum;Belegart;Nummer;Kunde;Bereich;Netto;USt;Brutto',
      '2026-12-01;Gutschrift;GS-2026-0001;Erika Muster;Theke & Sonstiges;-10,00;-2,00;-12,00',
      '2026-12-01;Rechnung;RE-2026-0002;Nordstern Fahrzeughandel GmbH;Fahrzeugverkauf;10000,00;2000,00;12000,00',
      '2026-12-01;Rechnung;RE-2026-0003;Erika Muster;Theke & Sonstiges;50,00;10,00;60,00',
      '2026-12-01;Rechnung;RE-2026-0001;Max Muster;Werkstatt;100,00;20,00;120,00',
    ])
  })

  it('offers the export in Cmd+K while the page is open', async () => {
    renderPage()
    await list(t.totals)
    const palette = renderHook(() => useMountedPageActions())

    const [action] = palette.result.current.filter((item) => item.id === 'revenue.exportCsv')
    expect(action.label).toBe(t.export)
    act(() => action.onSelect())

    expect(downloadCsv).toHaveBeenCalledTimes(1)
  })

  it('runs the export from ?action= once the figures are loaded', async () => {
    renderPage('/finance/revenue?action=revenue.exportCsv')
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
  })

  it('says so for a period without documents and disables the export', async () => {
    respond(EMPTY)
    renderPage()
    expect(await screen.findByText(t.empty)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: t.export })).toBeDisabled()
  })

  it('shows the load error with a retry', async () => {
    respond({}, 500)
    renderPage()
    expect(await screen.findByRole('button', { name: /erneut/i })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: t.totals })).not.toBeInTheDocument()
  })

  it('refuses a period that ends before it starts without asking the server', () => {
    renderPage('/finance/revenue?from=2026-12-02&to=2026-12-01')
    expect(screen.getByRole('alert')).toHaveTextContent(t.reversedPeriod)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('is closed to SALES', async () => {
    session.role = 'SALES'
    renderPage()
    expect(screen.queryByRole('heading', { name: t.title })).not.toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('shows English texts', async () => {
    await i18n.changeLanguage('en')
    renderPage()
    expect(await list(enFinance.revenue.totals)).toBeInTheDocument()
    expect(await list(enFinance.revenue.byGroup)).toHaveTextContent(enFinance.revenue.noGroup)
  })
})
