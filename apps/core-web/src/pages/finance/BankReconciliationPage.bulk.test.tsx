import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
    data: {
      bankReconciliationEnabled: true,
      activeTenant: { id: 'tenant-a', name: 'Tenant A', slug: 'tenant-a' },
    },
  }),
}))

const fin = deFinance.bankReconciliation

const PAYMENTS = [
  { id: 'tx-1', name: 'Anna Huber', amount: '120.00', quality: 'UNAMBIGUOUS', invoice: 'RE-2026-0101' },
  { id: 'tx-2', name: 'Bernd Maier', amount: '240.00', quality: 'UNAMBIGUOUS', invoice: 'RE-2026-0102' },
  { id: 'tx-3', name: 'Carla Wolf', amount: '360.00', quality: 'UNAMBIGUOUS', invoice: 'RE-2026-0103' },
  { id: 'tx-4', name: 'Dora Berger', amount: '75.50', quality: 'REVIEW', invoice: null },
  { id: 'tx-5', name: 'Emil Fuchs', amount: '9.99', quality: 'NONE', invoice: null },
]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const toRow = (payment: (typeof PAYMENTS)[number]) => ({
  id: payment.id,
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  amount: payment.amount,
  currency: 'EUR',
  is_credit: true,
  non_eur: false,
  remitter_name: payment.name,
  reference_text: payment.invoice ?? 'Zahlung',
  bank_ref: `REF-${payment.id}`,
  status: 'UNMATCHED',
  version: 1,
  createdAt: '2026-11-10T10:00:00.000Z',
})

const toOverviewItem = (payment: (typeof PAYMENTS)[number]) => ({
  transactionId: payment.id,
  version: 1,
  quality: payment.quality,
  bookingDate: '2026-11-10',
  remitterName: payment.name,
  referenceText: payment.invoice ?? 'Zahlung',
  isCredit: true,
  amount: payment.amount,
  match: payment.invoice
    ? { invoiceId: `inv-${payment.id}`, invoiceNumber: payment.invoice, customerName: payment.name, outstandingAmount: payment.amount }
    : null,
})

/** Stateful API: booked rows leave the list and the overview; `tx-2` is refused. */
function mockApi() {
  const confirms: { id: string; body: unknown }[] = []
  const undos: string[] = []
  const booked = new Set<string>()
  mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'http://test')
    const open = PAYMENTS.filter((payment) => !booked.has(payment.id))
    const [id, action] = pathname.split('/').slice(-2)
    if (action === 'confirm') {
      confirms.push({ id, body: JSON.parse(String(init?.body)) })
      if (id === 'tx-2') {
        return json({ code: 'BANK_INVOICE_NOT_OPEN', message: 'Invoice not open.', invoiceStatus: 'PAID' }, 409)
      }
      booked.add(id)
      return json({ id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] })
    }
    if (action === 'undo') {
      undos.push(id)
      booked.delete(id)
      return json({ id, status: 'UNMATCHED', version: 3, unallocatedAmount: '0.00', allocations: [] })
    }
    if (action === 'suggestions') return json({ data: [], referencedInvoices: [], recordedTransfers: [] })
    if (pathname.endsWith('/transactions/match-overview')) return json({ data: open.map(toOverviewItem) })
    if (pathname.endsWith('/transactions/summary')) {
      return json({ unmatchedCount: open.length, unmatchedOpenAmount: '805.49', matchedCount: 0, ignoredCount: 0 })
    }
    if (pathname.endsWith('/transactions')) {
      const match = searchParams.get('match')
      const data = open.filter((payment) => !match || payment.quality === match).map(toRow)
      return json({ data, meta: { nextCursor: null, hasNextPage: false } })
    }
    return json({ error: 'Not found' }, 404)
  })
  return { confirms, undos }
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BankReconciliationPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const qualities = (quality: string) => document.querySelectorAll(`[data-match-quality="${quality}"]`)

async function openReview() {
  fireEvent.click(await screen.findByRole('button', { name: fin.bulk.review }))
  return screen.findByRole('dialog')
}

describe('BankReconciliationPage bulk matching (AUT-2924)', () => {
  beforeEach(() => {
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
  })

  it('shows the match quality per row and filters the list by it', async () => {
    mockApi()
    renderPage()

    expect(await screen.findByTestId('bank-bulk-summary')).toHaveTextContent('3 von 5 eindeutig')
    await waitFor(() => expect(qualities('UNAMBIGUOUS')).toHaveLength(3))
    expect(qualities('REVIEW')).toHaveLength(1)
    expect(qualities('NONE')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: fin.match.NONE }))
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
    expect(screen.getByRole('option')).toHaveTextContent('Emil Fuchs')
  })

  it('books nothing before confirmation, reports each row and undoes the batch together', async () => {
    const calls = mockApi()
    renderPage()
    const dialog = await openReview()
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(3)
    expect(dialog).toHaveTextContent('Anna Huber')
    expect(dialog).toHaveTextContent('RE-2026-0101')
    expect(calls.confirms).toHaveLength(0)

    fireEvent.click(within(dialog).getByRole('checkbox', { name: /RE-2026-0103/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '2 buchen' }))

    await waitFor(() => expect(dialog.querySelectorAll('[data-bulk-result="booked"]')).toHaveLength(1))
    expect(dialog.querySelector('[data-bulk-result="failed"]')).toHaveTextContent('Rechnung ist nicht offen')
    expect(calls.confirms.map(({ id }) => id)).toEqual(['tx-1', 'tx-2'])
    expect(calls.confirms[0].body).toEqual({
      expectedVersion: 1,
      allocations: [{ invoiceId: 'inv-tx-1', amount: '120.00' }],
      source: 'RULES',
    })

    fireEvent.click(within(dialog).getAllByRole('button', { name: fin.bulk.close })[0])
    const notice = await screen.findByTestId('bank-batch-notice')
    expect(notice).toHaveTextContent('1 Zahlung gesammelt gebucht')
    fireEvent.click(within(notice).getByRole('button', { name: fin.bulk.undoAll }))

    await waitFor(() => expect(document.querySelectorAll('[data-bulk-result="undone"]')).toHaveLength(1))
    expect(calls.undos).toEqual(['tx-1'])
  })

  it('disables booking without a selection and says why', async () => {
    const calls = mockApi()
    renderPage()
    const dialog = await openReview()

    for (const box of within(dialog).getAllByRole('checkbox')) fireEvent.click(box)

    expect(within(dialog).getByRole('button', { name: '0 buchen' })).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(fin.bulk.noneSelected)
    expect(calls.confirms).toHaveLength(0)
  })
})
