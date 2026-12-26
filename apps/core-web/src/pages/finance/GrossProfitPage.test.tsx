import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { downloadCsv } from '@/lib/csv'
import { i18n } from '@/lib/i18n'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { GROSS_PROFIT_DOCUMENTS, GROSS_PROFIT_REPORT } from '../../../e2e/utils/gross-profit-mock'
import GrossProfitPage from './GrossProfitPage'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole, sites: [] as { id: string; name: string }[] }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role), useRetryAccess: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: session.sites }) }))

const t = deFinance.grossProfit

const requestedUrls = () => vi.mocked(fetchWithAuth).mock.calls.map((call) => String(call[0]))

function respond(body: object = GROSS_PROFIT_REPORT, status = 200) {
  vi.mocked(fetchWithAuth).mockImplementation((url) =>
    Promise.resolve(
      new Response(JSON.stringify(String(url).includes('row=') ? { ...body, documents: GROSS_PROFIT_DOCUMENTS } : body), {
        status,
      }),
    ),
  )
}

function renderPage(initial = '/finance/gross-profit') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[initial]}>
        <RequirePermission anyOf={['finance.gross_profit.read']}>
          <GrossProfitPage />
        </RequirePermission>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const rows = () => screen.findByRole('list', { name: t.title })

beforeEach(async () => {
  await i18n.changeLanguage('de')
  session.role = 'ACCOUNTING'
  session.sites = []
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(downloadCsv).mockReset()
  respond()
})

afterEach(cleanup)

describe('GrossProfitPage (AUT-4519)', () => {
  it('shows revenue, cost, gross profit and percent per area with last year', async () => {
    renderPage()
    const list = await rows()
    const counter = within(list).getByRole('button', { name: new RegExp(t.rows.parts_counter) })
    expect(counter).toHaveTextContent(/1\.150,00/)
    expect(counter).toHaveTextContent(/66,7/)
    expect(counter).toHaveTextContent(/Ohne bekannte Kosten: €\s250,00/)
    expect(within(list).getByRole('button', { name: new RegExp(t.rows.labour) })).toHaveTextContent(/Verkaufte Stunden: 124/)
    expect(list).toHaveTextContent(t.rows.total)
    expect(screen.getByText(/Importierte Belege ohne Kosten/)).toHaveTextContent('(Vorjahr: 12)')
    expect(requestedUrls()).toEqual(['/api/finance/gross-profit'])
  })

  it('shows the documents behind a row after a click and hides them again', async () => {
    renderPage()
    const button = within(await rows()).getByRole('button', { name: new RegExp(t.rows.parts_counter) })
    fireEvent.click(button)
    expect(await screen.findByRole('link', { name: 'RE-2026-0101' })).toHaveAttribute('href', '/sales/invoices/gp-inv')
    expect(screen.getByRole('link', { name: 'GS-2026-0007' })).toHaveAttribute('href', '/finance/credit-notes/gp-cn')
    expect(screen.getByText(new RegExp(t.costUnknown))).toBeInTheDocument()
    expect(requestedUrls()).toContain('/api/finance/gross-profit?row=parts_counter')
    fireEvent.click(button)
    await waitFor(() => expect(screen.queryByRole('link', { name: 'RE-2026-0101' })).not.toBeInTheDocument())
  })

  it('asks for the month, range and site of the URL, with all sites selectable', async () => {
    session.sites = [
      { id: 'site-1', name: 'Wien' },
      { id: 'site-2', name: 'Graz' },
    ]
    renderPage('/finance/gross-profit?month=2026-11&range=ytd&siteId=ALL')
    await rows()
    expect(requestedUrls()).toEqual(['/api/finance/gross-profit?month=2026-11&range=ytd&site_id=ALL'])
    expect(screen.getByRole('combobox', { name: t.site })).toHaveTextContent(t.allSites)
    expect(screen.getByRole('combobox', { name: t.range })).toHaveTextContent(t.rangeYtd)
  })

  it('exports the rows and the sum as CSV', async () => {
    renderPage()
    await rows()
    fireEvent.click(screen.getByRole('button', { name: t.export }))
    const [csv, fileName] = vi.mocked(downloadCsv).mock.calls[0]
    expect(fileName).toBe('rohertrag-2026-12-01_2026-12-25.csv')
    expect(csv.split('\r\n')).toHaveLength(8)
    expect(csv).toContain('1150,00')
    expect(csv).toContain(t.rows.total)
  })

  it('shows zero rows without documents for an empty month', async () => {
    respond()
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(
        new Response(JSON.stringify(String(url).includes('row=') ? { ...GROSS_PROFIT_REPORT, documents: [] } : GROSS_PROFIT_REPORT)),
      ),
    )
    renderPage('/finance/gross-profit?row=external')
    expect(await screen.findByText(t.noDocuments)).toBeInTheDocument()
  })

  it('falls back to the defaults for a month or row the URL gets wrong', async () => {
    renderPage('/finance/gross-profit?month=2026-13&row=nothing')
    expect(await rows()).toBeInTheDocument()
    expect(requestedUrls()).toEqual(['/api/finance/gross-profit'])
  })

  it('shows the error with a retry', async () => {
    respond({ message: 'x' }, 500)
    renderPage()
    expect(await screen.findByRole('button', { name: /erneut|wiederholen/i })).toBeInTheDocument()
  })

  it('shows the same page in English', async () => {
    await i18n.changeLanguage('en')
    renderPage()
    expect(await screen.findByRole('heading', { level: 1, name: enFinance.grossProfit.title })).toBeInTheDocument()
    expect(await screen.findByRole('list', { name: enFinance.grossProfit.title })).toHaveTextContent('Parts, counter')
  })

  it.each(['SALES', 'TECH'] as const)('refuses %s without asking for figures', (role) => {
    session.role = role
    renderPage()
    expect(screen.queryByRole('heading', { level: 1, name: t.title })).not.toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
