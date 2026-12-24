import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { changeUiLanguage } from '@/lib/i18n'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import BankReconciliationPage from './BankReconciliationPage'

const mockFetchWithAuth = vi.fn()

vi.mock('@/api/client', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))

vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({
    data: { bankReconciliationEnabled: true, activeTenant: { id: 'tenant-a', name: 'Tenant A', slug: 'tenant-a' } },
  }),
}))

const DE = deFinance.bankReconciliation
const EN = enFinance.bankReconciliation
const CHF_AMOUNT = /CHF\s*500,00/

const CHF_TX = {
  id: 'tx-chf-1',
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  amount: '500.00',
  currency: 'CHF',
  is_credit: true,
  non_eur: true,
  remitter_name: 'Schweizer Kunde AG',
  reference_text: 'RE-2026-0049',
  bank_ref: 'REF-CHF-1',
  status: 'UNMATCHED',
  version: 1,
  allocated_amount: '0.00',
  unallocated_amount: '500.00',
  createdAt: '2026-11-10T10:00:00.000Z',
}

function open(transaction: Record<string, unknown> = CHF_TX, { foreignCount = 1, path = '/' } = {}) {
  mockFetchWithAuth.mockImplementation(async (url: string) => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    if (url.startsWith('/api/bank-reconciliation/transactions/summary')) {
      return json({
        unmatchedCount: 8,
        unmatchedOpenAmount: '1250.50',
        unmatchedForeignCount: foreignCount,
        matchedCount: 0,
        ignoredCount: 1,
        followUpCount: 1,
      })
    }
    if (url.endsWith('/suggestions')) return json({ data: [], referencedInvoices: [], recordedTransfers: [] })
    if (url.startsWith('/api/bank-reconciliation/transactions?')) {
      return json({ data: [transaction], meta: { nextCursor: null, hasNextPage: false } })
    }
    return json({ data: [] })
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <BankReconciliationPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function expectNoMatching(copy: typeof DE) {
  const notice = screen.getByTestId('bank-foreign-currency')
  expect(notice).toHaveTextContent(copy.foreignCurrency.title)
  expect(notice).toHaveTextContent(copy.foreignCurrency.nextStep)
  expect(screen.queryByText(copy.suggestionsHeading)).not.toBeInTheDocument()
  expect(screen.queryByRole('searchbox', { name: copy.manual.searchLabel })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: copy.actions.confirm })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: copy.actions.ignore })).toBeInTheDocument()
}

describe('BankReconciliationPage foreign currency (AUT-2920)', () => {
  beforeEach(async () => {
    mockFetchWithAuth.mockReset()
    await changeUiLanguage('de')
  })

  afterEach(cleanup)

  it('names CHF in list, detail and open sum and replaces matching with the reason', async () => {
    open()

    expect(await screen.findByRole('option')).toHaveTextContent(CHF_AMOUNT)
    await waitFor(() => expect(screen.getByTestId('bank-open-summary')).toHaveTextContent(/^Offen: 7 Umsätze · €\s*1\.250,50 \+ 1 in Fremdwährung$/))
    expectNoMatching(DE)
    expect(screen.queryByText(/€\s*500,00/)).not.toBeInTheDocument()
  })

  it('shows the reason and the open sum in English', async () => {
    await changeUiLanguage('en')
    open()

    await screen.findByRole('option')
    await waitFor(() => expect(screen.getByTestId('bank-open-summary')).toHaveTextContent(/^Open: 7 transactions · €\s*1\.250,50 \+ 1 in foreign currency$/))
    expectNoMatching(EN)
  })

  it('shows the currency of the booking in the follow-up list', async () => {
    open()

    await screen.findByRole('option')
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${DE.accounting.open}`) }))
    const row = await screen.findByTestId('bank-follow-up-row')
    expect(row).toHaveTextContent(CHF_AMOUNT)
    expect(row).not.toHaveTextContent('€')
  })

  it('shows the currency in the undo dialog of an ignored booking', async () => {
    open(
      { ...CHF_TX, status: 'IGNORED', ignored_reason: 'x', ignored_at: '2026-11-11T08:00:00.000Z' },
      { path: '/?status=IGNORED' },
    )

    await screen.findByRole('option')
    fireEvent.click(screen.getByRole('button', { name: DE.actions.undo }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(CHF_AMOUNT)).toBeInTheDocument()
    expect(dialog).not.toHaveTextContent('€')
  })

  it('keeps suggestions, search and a sum without addition for a Euro booking', async () => {
    open({ ...CHF_TX, currency: 'EUR', non_eur: false }, { foreignCount: 0 })

    await screen.findByRole('option')
    expect(await screen.findByText(DE.noSuggestions)).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: DE.manual.searchLabel })).toBeInTheDocument()
    expect(screen.queryByTestId('bank-foreign-currency')).not.toBeInTheDocument()
    expect(screen.getByTestId('bank-open-summary')).toHaveTextContent(/^Offen: 8 Umsätze · €\s*1\.250,50$/)
  })
})
