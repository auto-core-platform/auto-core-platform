import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { clearUndoEligibleEntry } from '@/features/interaction/undo-eligible-entry-store'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import BankReconciliationPage from './BankReconciliationPage'

registerGermanUiForTests()

const mockFetchWithAuth = vi.fn()
vi.mock('@/api/client', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({
    data: { bankReconciliationEnabled: true, activeTenant: { id: 't', name: 'T', slug: 't' } },
  }),
}))

const TX = {
  id: 'tx-1',
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  amount: '358.80',
  currency: 'EUR',
  is_credit: true,
  non_eur: false,
  remitter_name: 'Markus Gruber',
  remitter_iban_last4: '4321',
  reference_text: 'Re.Nr. 2026/0009 Service',
  bank_ref: 'REF-1',
  status: 'UNMATCHED' as const,
  version: 1,
  createdAt: '2026-11-10T10:00:00.000Z',
}

const CANDIDATE = {
  invoiceId: 'inv-4',
  invoiceNumber: 'RE-2026-0004',
  customerName: 'Markus Gruber',
  outstandingAmount: '300.00',
  suggestedAmount: '300.00',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function mockApi(candidates: () => Response) {
  mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/bank-reconciliation/transactions?')) {
      return json({ data: [TX], meta: { nextCursor: null, hasNextPage: false } })
    }
    if (url.endsWith('/suggestions')) return json({ data: [] })
    if (url.includes('/candidates?')) return candidates()
    if (url.endsWith('/confirm') && init?.method === 'POST') {
      return json({ id: 'tx-1', status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] })
    }
    return json({ error: 'Not found' }, 404)
  })
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <BankReconciliationPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const m = deFinance.bankReconciliation.manual
const searchInput = () => screen.findByRole('searchbox', { name: m.searchLabel })
const confirmButton = () => screen.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })

async function searchAndPick() {
  fireEvent.change(await searchInput(), { target: { value: '0004' } })
  fireEvent.click(await screen.findByRole('button', { name: /RE-2026-0004/ }))
  return (await screen.findByLabelText(m.amountLabel)) as HTMLInputElement
}

describe('Bank reconciliation manual invoice search (AUT-1314)', () => {
  beforeEach(() => {
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })
  afterEach(cleanup)

  it('assigns a transfer without suggestion to a searched invoice with a prefilled, editable amount', async () => {
    mockApi(() => json({ data: [CANDIDATE] }))
    renderPage()
    expect(await screen.findByText(deFinance.bankReconciliation.noSuggestions)).toBeInTheDocument()
    expect(confirmButton()).toBeDisabled()

    const amount = await searchAndPick()
    expect(amount.value).toBe('300.00')
    fireEvent.change(amount, { target: { value: '120,50' } })
    await waitFor(() => expect(confirmButton()).toBeEnabled())
    fireEvent.click(confirmButton())

    await waitFor(() => {
      const call = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/confirm'))
      expect(JSON.parse((call?.[1] as RequestInit).body as string)).toEqual({
        transactionVersion: 1,
        allocations: [{ invoiceId: 'inv-4', amount: '120.50' }],
        source: 'MANUAL',
      })
    })
  })

  it('blocks amounts above transfer remainder or open amount with a plain-text message', async () => {
    mockApi(() => json({ data: [CANDIDATE] }))
    renderPage()
    const amount = await searchAndPick()
    fireEvent.change(amount, { target: { value: '300,01' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/Maximal\s*€\s*300,00/)
    expect(confirmButton()).toBeDisabled()
    expect(mockFetchWithAuth.mock.calls.some(([url]) => String(url).endsWith('/confirm'))).toBe(false)
  })

  it('confirms with Enter inside the amount field', async () => {
    mockApi(() => json({ data: [CANDIDATE] }))
    renderPage()
    const amount = await searchAndPick()
    fireEvent.keyDown(amount, { key: 'Enter' })
    await waitFor(() =>
      expect(mockFetchWithAuth.mock.calls.some(([url]) => String(url).endsWith('/confirm'))).toBe(true),
    )
  })

  it('focuses the search field with the / key', async () => {
    mockApi(() => json({ data: [] }))
    renderPage()
    const input = await searchInput()
    fireEvent.keyDown(document.body, { key: '/' })
    expect(input).toHaveFocus()
  })

  it('shows empty and error states of the search', async () => {
    mockApi(() => json({ data: [] }))
    renderPage()
    fireEvent.change(await searchInput(), { target: { value: 'zzz' } })
    expect(await screen.findByText(m.noResults)).toBeInTheDocument()
    cleanup()

    mockApi(() => json({ message: 'boom' }, 500))
    renderPage()
    fireEvent.change(await searchInput(), { target: { value: 'zzz' } })
    expect(await screen.findByText(m.searchFailed)).toBeInTheDocument()
  })
})
