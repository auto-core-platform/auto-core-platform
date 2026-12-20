import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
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
    data: { bankReconciliationEnabled: true, activeTenant: { id: 'tenant-a', name: 'Tenant A', slug: 'tenant-a' } },
  }),
}))

const DEBIT = {
  id: 'tx-debit',
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  amount: '747.94',
  currency: 'EUR',
  is_credit: false,
  non_eur: false,
  remitter_name: 'Teile Lieferant GmbH',
  remitter_iban_last4: '4321',
  reference_text: 'RE-4711',
  bank_ref: 'REF-D1',
  status: 'UNMATCHED' as const,
  version: 1,
  createdAt: '2026-11-10T10:00:00.000Z',
  allocated_amount: '0.00',
  unallocated_amount: '747.94',
  allocations: [],
}

const BILL_SUGGESTION = {
  invoiceId: 'er-1',
  invoiceNumber: 'ER-2026-0001',
  outstandingAmount: '763.20',
  suggestedAmount: '747.94',
  remainingInvoiceAmount: '0.00',
  unallocatedTransferAmount: '0.00',
  score: 100,
  reasons: [
    { code: 'SKONTO_AMOUNT', value: '15.26' },
    { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-4711' },
    { code: 'IBAN_MATCHES_VENDOR', value: 'Teile Lieferant GmbH' },
  ],
}

const page = (data: unknown[]) =>
  new Response(JSON.stringify({ data, meta: { nextCursor: null, hasNextPage: false } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <BankReconciliationPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('BankReconciliationPage: debits against incoming bills (AUT-2914)', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset()
  })
  afterEach(cleanup)

  it('shows the open debit with the bill suggestion, Skonto and no ignore action', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('/summary')) {
        return json({ unmatchedCount: 1, unmatchedOpenAmount: '0.00', matchedCount: 0, ignoredCount: 0 })
      }
      if (url.includes('status=UNMATCHED')) return page([DEBIT])
      if (url.includes('/tx-debit/suggestions')) return json({ data: [BILL_SUGGESTION], referencedInvoices: [] })
      return page([])
    })
    renderPage()
    const suggestion = await screen.findByText('ER-2026-0001')
    const card = suggestion.closest('button') as HTMLElement
    expect(within(card).getByText(/Skonto .*15,26/)).toBeInTheDocument()
    expect(within(card).getByText('Rechnung RE-4711')).toBeInTheDocument()
    expect(within(card).getByText(deFinance.bankReconciliation.reasons.IBAN_MATCHES_VENDOR)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.bankReconciliation.actions.ignore })).toBeNull()
  })

  it('confirms the suggested bill with the bank version', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/summary')) {
        return json({ unmatchedCount: 1, unmatchedOpenAmount: '0.00', matchedCount: 0, ignoredCount: 0 })
      }
      if (url.endsWith('/tx-debit/confirm') && init?.method === 'POST') {
        return json({ id: 'tx-debit', status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] })
      }
      if (url.includes('status=UNMATCHED')) return page([DEBIT])
      if (url.includes('/tx-debit/suggestions')) return json({ data: [BILL_SUGGESTION], referencedInvoices: [] })
      return page([])
    })
    renderPage()
    await screen.findByText('ER-2026-0001')
    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }))
    await waitFor(() => {
      const call = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/tx-debit/confirm'))
      expect(call).toBeTruthy()
      expect(JSON.parse((call?.[1] as RequestInit).body as string)).toMatchObject({
        expectedVersion: 1,
        invoiceId: 'er-1',
      })
    })
  })

  it('lists a debit without a matching bill under Ignoriert with the new note', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('/summary')) {
        return json({ unmatchedCount: 0, unmatchedOpenAmount: '0.00', matchedCount: 0, ignoredCount: 0 })
      }
      if (url.includes('status=IGNORED') && url.includes('direction=DEBIT')) {
        return page([{ ...DEBIT, id: 'tx-fee', remitter_name: 'Bank Entgelt', status: 'IGNORED' as const }])
      }
      return page([])
    })
    renderPage()
    fireEvent.mouseDown(await screen.findByRole('tab', { name: new RegExp(deFinance.bankReconciliation.filters.ignored) }), { button: 0 })
    fireEvent.click(await screen.findByRole('button', { name: deFinance.bankReconciliation.ignored.debits }))
    expect(await screen.findByTestId('bank-debit-note')).toHaveTextContent(
      'Zahlungsausgang ohne passende Eingangsrechnung',
    )
  })
})
