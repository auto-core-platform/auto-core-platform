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
    data: {
      bankReconciliationEnabled: true,
      activeTenant: { id: 'tenant-a', name: 'Tenant A', slug: 'tenant-a' },
    },
  }),
}))

const base = {
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  currency: 'EUR',
  non_eur: false,
  remitter_iban_last4: '4321',
  status: 'IGNORED' as const,
  version: 2,
  createdAt: '2026-11-10T10:00:00.000Z',
  ignored_reason: null,
  ignored_by: null,
  ignored_at: null,
}

const CREDIT = {
  ...base,
  id: 'tx-credit',
  amount: '99.99',
  is_credit: true,
  remitter_name: 'Max Mustermann',
  reference_text: 'Privat',
  bank_ref: 'REF-C',
  ignored_reason: 'Private Einzahlung',
  ignored_by: 'buchhaltung@example.com',
  ignored_at: '2026-11-12T09:30:00.000Z',
}

const DEBIT = {
  ...base,
  id: 'tx-debit',
  amount: '120.00',
  is_credit: false,
  remitter_name: 'Stadtwerke',
  reference_text: 'Strom Dezember',
  bank_ref: 'REF-D',
  version: 1,
}

function page(data: unknown[]) {
  return new Response(JSON.stringify({ data, meta: { nextCursor: null, hasNextPage: false } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderIgnored() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/?status=IGNORED']}>
        <BankReconciliationPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const ignoredCopy = deFinance.bankReconciliation.ignored

describe('BankReconciliationPage Ignored tab (AUT-1321)', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset()
    mockFetchWithAuth.mockImplementation(async (url: string) =>
      page(url.includes('direction=DEBIT') ? [DEBIT] : [CREDIT]),
    )
  })
  afterEach(cleanup)

  it('shows reason, user and time of an ignored credit in list and detail, requesting credits only', async () => {
    renderIgnored()
    const row = await screen.findByTestId('bank-ignored-row')
    expect(row).toHaveTextContent('Private Einzahlung')
    expect(row).toHaveTextContent('buchhaltung@example.com')
    const detail = await screen.findByTestId('bank-ignored-detail')
    expect(within(detail).getByText('Private Einzahlung')).toBeInTheDocument()
    expect(within(detail).getByText('buchhaltung@example.com')).toBeInTheDocument()
    expect(within(detail).getByText('12.11.2026, 10:30')).toBeInTheDocument()
    expect(mockFetchWithAuth.mock.calls[0][0]).toContain('direction=CREDIT')
    expect(screen.queryByText(DEBIT.reference_text)).not.toBeInTheDocument()
  })

  it('lists skipped debits apart, with a note and without an undo action', async () => {
    renderIgnored()
    await screen.findByTestId('bank-ignored-row')
    fireEvent.click(screen.getByRole('button', { name: ignoredCopy.debits }))
    expect(await screen.findByTestId('bank-debit-note')).toHaveTextContent(ignoredCopy.debitNote)
    expect(screen.queryByTestId('bank-ignored-row')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.bankReconciliation.actions.undo })).not.toBeInTheDocument()
    expect(mockFetchWithAuth.mock.calls.at(-1)?.[0]).toContain('direction=DEBIT')
  })

  it('shows the empty state when nothing was ignored', async () => {
    mockFetchWithAuth.mockImplementation(async () => page([]))
    renderIgnored()
    expect(await screen.findByText(deFinance.bankReconciliation.emptyIgnoredTitle)).toBeInTheDocument()
  })

  it('shows a retryable error when loading fails', async () => {
    mockFetchWithAuth.mockImplementation(async () => new Response('{}', { status: 500 }))
    renderIgnored()
    await waitFor(() => expect(screen.getByText(deFinance.bankReconciliation.loadFailed)).toBeInTheDocument())
  })
})
