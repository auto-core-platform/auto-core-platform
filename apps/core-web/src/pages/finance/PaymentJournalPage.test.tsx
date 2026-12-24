import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { fetchCursorListPage } from '@/api/cursor-list-fetch'
import { mockListLayout } from '@/components/data-table/data-table-infinite-test-utils'
import { triggerBlobDownload } from '@/lib/download'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import PaymentJournalPage from './PaymentJournalPage'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/cursor-list-fetch', () => ({ fetchCursorListPage: vi.fn(), fetchCursorListCount: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'tenant-a',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
  useScopeHandshakeBlocking: () => false,
  useScopeExplicitRefreshRequired: () => false,
}))
vi.mock('@/features/saved-views/SavedViewsProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/saved-views/SavedViewsProvider')>()
  return {
    ...actual,
    useSavedViews: () => ({
      savedViews: [],
      isLoading: false,
      isOfflineError: false,
      addSavedView: vi.fn(),
      renameSavedView: vi.fn(),
      removeSavedView: vi.fn(),
      shareSavedView: vi.fn(),
      copySavedView: vi.fn(),
      renamingView: null,
      requestRename: vi.fn(),
      cancelRename: vi.fn(),
    }),
  }
})

const t = deFinance.paymentJournal

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind: 'PAYMENT',
    date: '2026-03-10',
    recordedAt: '2026-03-10T09:00:00.000Z',
    valueDate: '2026-03-10',
    invoiceId: `inv-${id}`,
    invoiceNumber: `RE-${id}`,
    customerName: 'Muster GmbH',
    siteName: 'Wien',
    method: 'CARD',
    amount: '50.00',
    currency: 'EUR',
    countsAsMoney: true,
    reversed: false,
    reference: null,
    receiptNumber: null,
    userName: 'Anna Beispiel',
    ...overrides,
  }
}

const ROWS = [
  row('1', { method: 'CASH', amount: '100.00', receiptNumber: 'KASSA-7' }),
  row('2', { reversed: true, amount: '30.00' }),
  row('3:R', { kind: 'REVERSAL', amount: '-30.00' }),
  row('4', { method: 'CREDIT_OFFSET', amount: '40.00', countsAsMoney: false }),
]

const SUMMARY = {
  from: '2026-03-10',
  to: '2026-03-10',
  entryCount: 4,
  totals: [{ currency: 'EUR', cash: '100.00', card: '0.00', bankTransfer: '0.00', payout: '-20.00', total: '80.00', offset: '40.00' }],
  sites: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Wien' }],
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let rows: ReturnType<typeof row>[]
let summary: () => Response

beforeEach(() => {
  mockListLayout()
  session.role = 'ACCOUNTING'
  rows = ROWS
  summary = () => json(SUMMARY)
  vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
    String(url).includes('/export.csv') ? new Response('csv') : summary(),
  )
  vi.mocked(fetchCursorListPage).mockImplementation(async () => ({
    data: rows,
    meta: { nextCursor: null, hasNextPage: false, limit: 50 },
  }))
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderPage(path = '/finance/payment-journal') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path='/finance/payment-journal'
            element={
              <RequirePermission anyOf={['finance.receivables.read']}>
                <PaymentJournalPage />
              </RequirePermission>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const requested = () => vi.mocked(fetchCursorListPage).mock.calls.map(([url]) => String(url))

describe('PaymentJournalPage', () => {
  it('shows the totals of the whole filter and marks reversals and offsets', async () => {
    renderPage()
    expect(await screen.findByTestId('journal-total-EUR')).toHaveTextContent('80,00')
    expect(screen.getByTestId('journal-total-payout-EUR')).toHaveTextContent(/-.*20,00/)
    expect(screen.getByText(/^Verrechnet:/)).toHaveTextContent(/40,00/)
    expect(await screen.findByRole('link', { name: 'RE-3:R' })).toHaveAttribute('href', '/sales/invoices/inv-3:R')
    expect(screen.getByText(t.flags.reversal)).toBeInTheDocument()
    expect(screen.getByText(t.flags.reversed)).toBeInTheDocument()
    expect(screen.getByText(t.flags.notMoney)).toBeInTheDocument()
    expect(screen.getByText('KASSA-7')).toBeInTheDocument()
    // No period in the URL means today: the API decides, the fields show what it used.
    expect(requested()[0]).toBe('/api/finance/payment-journal?limit=50')
    expect(screen.getByRole('textbox', { name: t.filters.from })).toHaveValue('10.03.2026')
  })

  it('sends the filter of the URL to list, totals and CSV', async () => {
    const siteId = '22222222-2222-4222-8222-222222222222'
    summary = () => json({ ...SUMMARY, sites: [...SUMMARY.sites, { id: siteId, name: 'Graz' }] })
    const query = `from=2026-03-01&to=2026-03-09&dateBasis=value&method=CASH&siteId=${siteId}`
    renderPage(`/finance/payment-journal?${query}`)
    fireEvent.click(await screen.findByRole('button', { name: t.export }))
    expect(screen.getByRole('combobox', { name: t.filters.site })).toHaveTextContent('Graz')
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.anything(), 'zahlungsjournal.csv'))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))
    expect(urls).toContain(`/api/finance/payment-journal/summary?${query}`)
    expect(urls).toContain(`/api/finance/payment-journal/export.csv?${query}`)
    expect(requested()[0]).toBe(`/api/finance/payment-journal?${query}&limit=50`)
  })

  it('says that nothing was paid and offers no export', async () => {
    rows = []
    summary = () =>
      json({ ...SUMMARY, entryCount: 0, totals: [{ ...SUMMARY.totals[0], cash: '0.00', payout: '0.00', total: '0.00', offset: '0.00' }] })
    renderPage()
    expect((await screen.findAllByText(t.empty))[0]).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.export })).not.toBeInTheDocument()
  })

  it('reports a failed total instead of showing zeros', async () => {
    summary = () => json({ message: 'boom' }, 500)
    renderPage()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByTestId('payment-journal-totals')).not.toBeInTheDocument()
  })

  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)('opens for %s', async (role) => {
    session.role = role
    renderPage()
    expect(await screen.findByRole('heading', { name: t.title })).toBeInTheDocument()
  })

  it.each(['SALES', 'TECH'] as const)('shows no access for %s and loads nothing', async (role) => {
    session.role = role
    renderPage()
    expect(await screen.findByText(deCommon.access.none)).toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(fetchCursorListPage).not.toHaveBeenCalled()
  })

  it('has a hint that explains the two dates', async () => {
    renderPage()
    const hint = await screen.findByRole('button', { name: t.pageHintLabel })
    fireEvent.click(hint)
    expect(within(await screen.findByRole('dialog')).getByText(t.pageHint)).toBeInTheDocument()
  })
})
