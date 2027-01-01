import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { resetClientSession } from '@/auth/client-session-reset'
import { UndoEligibleEntrySessionSync } from '@/features/interaction/use-undo-eligible-entry'
import { clearUndoEligibleEntry, getBankUndoEligibleEntry } from '@/features/interaction/undo-eligible-entry-store'
import { registerGermanUiForTests } from '@/test/german-ui'
import { bankSuggestionFixture } from '@/test/bank-suggestions'
import { formatIsoDateOnly } from '@/lib/format'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import BankReconciliationPage from './BankReconciliationPage'

registerGermanUiForTests()

const mockFetchWithAuth = vi.fn()

vi.mock('@/api/client', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
}))

let mockActiveRole: 'OWNER' | 'ADMIN' | null = 'OWNER'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockActiveRole) }))

vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({
    data: {
      bankReconciliationEnabled: true,
      activeTenant: { id: 'tenant-a', name: 'Tenant A', slug: 'tenant-a' },
    },
  }),
}))

const TX_1 = {
  id: 'tx-1',
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  amount: '1250.50',
  currency: 'EUR',
  is_credit: true,
  non_eur: false,
  remitter_name: 'Max Mustermann',
  remitter_iban_last4: '4321',
  reference_text: 'Rechnung RE-2026-0042',
  bank_ref: 'REF-1',
  status: 'UNMATCHED' as const,
  version: 1,
  createdAt: '2026-11-10T10:00:00.000Z',
}

const TX_2 = {
  id: 'tx-2',
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-11',
  value_date: '2026-11-11',
  amount: '400.00',
  currency: 'EUR',
  is_credit: true,
  non_eur: false,
  remitter_name: 'Erika Musterfrau',
  remitter_iban_last4: '8765',
  reference_text: 'RE-2026-0043',
  bank_ref: 'REF-2',
  status: 'UNMATCHED' as const,
  version: 1,
  createdAt: '2026-11-11T10:00:00.000Z',
}

const SUGGESTIONS_TX_1 = {
  data: [
    {
      invoiceId: 'inv-1',
      invoiceNumber: 'RE-2026-0042',
      outstandingAmount: '1250.50',
      suggestedAmount: '1250.50',
      remainingInvoiceAmount: '0.00',
      unallocatedTransferAmount: '0.00',
      score: 100,
      reasons: [
        { code: 'AMOUNT_EXACT', value: '1250.50' },
        { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-2026-0042' },
        { code: 'IBAN_SEEN_BEFORE', value: '4321' },
        { code: 'NAME_SIMILAR', value: 'Max Mustermann' },
      ],
    },
    {
      invoiceId: 'inv-2',
      invoiceNumber: 'RE-2026-0041',
      outstandingAmount: '1250.50',
      suggestedAmount: '1250.50',
      remainingInvoiceAmount: '0.00',
      unallocatedTransferAmount: '0.00',
      score: 20,
      reasons: [{ code: 'AMOUNT_EXACT', value: '1250.50' }],
    },
    {
      invoiceId: 'inv-3',
      invoiceNumber: 'RE-2026-0040',
      outstandingAmount: '1200.00',
      suggestedAmount: '1200.00',
      remainingInvoiceAmount: '0.00',
      unallocatedTransferAmount: '50.50',
      score: 5,
      reasons: [{ code: 'NAME_SIMILAR', value: 'Max Mustermann' }],
    },
  ],
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function renderPage(queryClient = createTestQueryClient()) {
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <UndoEligibleEntrySessionSync />
          <BankReconciliationPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  }
}

async function ignoreViaDialog() {
  fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.keyDown(within(dialog).getByRole('group'), { key: '1' })
  fireEvent.keyDown(within(dialog).getByRole('group'), { key: 'Enter' })
}

describe('BankReconciliationPage (AUT-1004)', () => {
  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/bank-reconciliation/transactions/summary')) {
        return jsonResponse({
          unmatchedCount: 5,
          unmatchedOpenAmount: '2326.80',
          matchedCount: 7,
          ignoredCount: 1,
        })
      }
      if (url.startsWith('/api/bank-reconciliation/transactions?') || url === '/api/bank-reconciliation/transactions') {
        return jsonResponse({ data: [TX_1, TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(SUGGESTIONS_TX_1)
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        return jsonResponse({
          id: 'tx-1',
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
        })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
  })

  it('Scenario 1: shows top suggestion reasons with matched values and alternatives 2-3', async () => {
    renderPage()

    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    const topCard = screen.getByRole('button', {
      name: new RegExp(deFinance.bankReconciliation.topSuggestionBadge),
    })
    expect(within(topCard).getByText(/^Betrag\s*€\s*1\.250,50$/)).toBeInTheDocument()
    expect(within(topCard).getByText(/^Rechnung\s+RE-2026-0042$/)).toBeInTheDocument()
    expect(within(topCard).getByText(/^IBAN\s*•+\s*4321$/)).toBeInTheDocument()
    expect(within(topCard).getByText(/^Name\s+Max Mustermann$/)).toBeInTheDocument()
    expect(screen.getByText('RE-2026-0041')).toBeInTheDocument()
    expect(screen.getByText('RE-2026-0040')).toBeInTheDocument()
  })

  it('Scenario 2 & 3: confirm drops confirmed row from list and undo restores row and suggestions', async () => {
    let confirmed = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/bank-reconciliation/transactions?') || url === '/api/bank-reconciliation/transactions') {
        return jsonResponse({ data: confirmed ? [TX_2] : [TX_1, TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(confirmed ? { data: [] } : SUGGESTIONS_TX_1)
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        confirmed = true
        return jsonResponse({
          id: 'tx-1',
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
        confirmed = false
        return jsonResponse({
          id: 'tx-1',
          status: 'UNMATCHED',
          version: 3,
          unallocatedAmount: '1250.50',
          allocations: [],
        })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })

    const { getByRole } = renderPage()

    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Enter' })

    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
      expect(getByRole('option', { name: /Erika Musterfrau/i })).toHaveAttribute('aria-selected', 'true')
      expect(getBankUndoEligibleEntry()).not.toBeNull()
    })

    const { runLatestEligibleUndoFromShortcut } = await import('@/features/interaction/undo-eligible-entry-store')
    act(() => {
      runLatestEligibleUndoFromShortcut()
    })

    await waitFor(() => {
      expect(getByRole('option', { name: /Max Mustermann/i })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('RE-2026-0042')).toBeInTheDocument()
      expect(screen.queryByText(deFinance.bankReconciliation.noSuggestions)).not.toBeInTheDocument()
    })
  })

  it('AUT-1332: Enter on a focused row moves focus to the next transaction, not <body>', async () => {
    let confirmed = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/bank-reconciliation/transactions?') || url === '/api/bank-reconciliation/transactions') {
        return jsonResponse({ data: confirmed ? [TX_2] : [TX_1, TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(SUGGESTIONS_TX_1)
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        confirmed = true
        return jsonResponse({
          id: 'tx-1',
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
        })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })

    const { getByRole } = renderPage()
    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    const firstRow = getByRole('option', { name: /Max Mustermann/i })
    firstRow.focus()
    expect(document.activeElement).toBe(firstRow)
    fireEvent.keyDown(firstRow, { key: 'Enter' })

    await waitFor(() => {
      const next = getByRole('option', { name: /Erika Musterfrau/i })
      expect(next).toHaveAttribute('aria-selected', 'true')
      expect(document.activeElement).toBe(next)
    })
  })

  it('Scenario 4: ArrowDown and ArrowUp move selection without confirming anything', async () => {
    renderPage()

    const firstRow = await screen.findByRole('option', { name: /Max Mustermann/i })
    const secondRow = screen.getByRole('option', { name: /Erika Musterfrau/i })
    expect(firstRow).toHaveAttribute('aria-selected', 'true')
    expect(secondRow).toHaveAttribute('aria-selected', 'false')

    fireEvent.keyDown(document, { key: 'ArrowDown' })
    await waitFor(() => {
      expect(secondRow).toHaveAttribute('aria-selected', 'true')
    })

    fireEvent.keyDown(document, { key: 'ArrowUp' })
    await waitFor(() => {
      expect(firstRow).toHaveAttribute('aria-selected', 'true')
    })

    const confirmCalls = mockFetchWithAuth.mock.calls.filter(
      ([url, init]) => String(url).includes('/confirm') && (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(confirmCalls).toHaveLength(0)
  })

  it('Enter confirms when focus is on a transaction row or suggestion card, but not on [data-action-id] buttons', async () => {
    renderPage()

    const firstRow = await screen.findByRole('option', { name: /Max Mustermann/i })
    await screen.findByText('RE-2026-0042')

    firstRow.focus()
    fireEvent.keyDown(firstRow, { key: 'Enter' })

    await waitFor(() => {
      const confirmCalls = mockFetchWithAuth.mock.calls.filter(
        ([url, init]) => String(url).includes('/confirm') && (init as RequestInit | undefined)?.method === 'POST',
      )
      expect(confirmCalls).toHaveLength(1)
    })

    const ignoreButton = screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore })
    ignoreButton.focus()
    fireEvent.keyDown(ignoreButton, { key: 'Enter' })

    const confirmCallsAfterIgnoreKeyDown = mockFetchWithAuth.mock.calls.filter(
      ([url, init]) => String(url).includes('/confirm') && (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(confirmCallsAfterIgnoreKeyDown).toHaveLength(1)
  })

  it('AUT-1316: Enter does not confirm a weak suggestion until it is picked explicitly, and warns on conflicting invoice number', async () => {
    const weakTx = {
      ...TX_1,
      reference_text: 'RE-2026-0009 Anzahlung',
      remitter_name: 'Andrea Steiner',
    }
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/bank-reconciliation/transactions?') || url === '/api/bank-reconciliation/transactions') {
        return jsonResponse({ data: [weakTx], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse({
          data: [
            {
              ...SUGGESTIONS_TX_1.data[2],
              invoiceId: 'inv-10',
              invoiceNumber: 'RE-2026-0010',
              reasons: [{ code: 'NAME_SIMILAR', value: 'Andrea Steiner' }],
            },
          ],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        return jsonResponse({ id: 'tx-1', status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })
    const confirmCalls = () =>
      mockFetchWithAuth.mock.calls.filter(
        ([url, init]) => String(url).includes('/confirm') && (init as RequestInit | undefined)?.method === 'POST',
      )

    const infoSpy = vi.spyOn(toast, 'info')
    renderPage()
    expect(await screen.findByText('RE-2026-0010')).toBeInTheDocument()
    expect(screen.queryByText(deFinance.bankReconciliation.topSuggestionBadge)).not.toBeInTheDocument()
    expect(screen.getByText(deFinance.bankReconciliation.confidence.weak)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('RE-2026-0009')

    fireEvent.keyDown(document, { key: 'Enter' })
    expect(infoSpy).toHaveBeenCalledWith(
      deFinance.bankReconciliation.weakNeedsSelection,
      expect.objectContaining({ id: 'bank-weak-needs-selection' }),
    )
    expect(confirmCalls()).toHaveLength(0)

    fireEvent.keyDown(document, { key: '1' })
    fireEvent.keyDown(document, { key: 'Enter' })
    await waitFor(() => expect(confirmCalls()).toHaveLength(1))
  })

  it('AUT-2917: equally good top matches preselect nothing, Enter books nothing until one is picked', async () => {
    const tied = ['RE-2026-0012', 'RE-2026-0021'].map((number, index) => ({
      ...SUGGESTIONS_TX_1.data[1],
      invoiceId: `inv-tie-${index}`,
      invoiceNumber: number,
      score: 25,
    }))
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/bank-reconciliation/transactions?') || url === '/api/bank-reconciliation/transactions') {
        return jsonResponse({ data: [{ ...TX_1, reference_text: 'Danke' }], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') return jsonResponse({ data: tied })
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        return jsonResponse({ id: 'tx-1', status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })
    const confirmBodies = () =>
      mockFetchWithAuth.mock.calls
        .filter(([url]) => String(url).includes('/confirm'))
        .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
    const hint = deFinance.bankReconciliation.tiedSuggestions.replace('{{count}}', '2')

    renderPage()
    expect(await screen.findByText(hint)).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveAccessibleDescription(hint)
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(confirmBodies()).toHaveLength(0)

    fireEvent.keyDown(document, { key: '2' })
    expect(screen.queryByText(hint)).not.toBeInTheDocument()
    expect(confirm).toBeEnabled()
    fireEvent.keyDown(document, { key: 'Enter' })
    await waitFor(() => expect(confirmBodies()).toMatchObject([{ invoiceId: 'inv-tie-1' }]))
  })

  it('Anti-criterion: tenant switch session reset clears the transaction list and undo entry', async () => {
    const { queryClient } = renderPage()

    await screen.findByRole('button', { name: new RegExp(deFinance.bankReconciliation.topSuggestionBadge) })
    fireEvent.keyDown(document, { key: 'Enter' })

    await waitFor(() => {
      expect(getBankUndoEligibleEntry()).not.toBeNull()
    })

    // Simulate tenant switch: backend returns empty list for the new tenant
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (String(url).startsWith('/api/bank-reconciliation/transactions')) {
        return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
      }
      return jsonResponse({ data: [] })
    })

    await act(async () => {
      await resetClientSession(queryClient, 'context')
    })

    await waitFor(() => {
      expect(getBankUndoEligibleEntry()).toBeNull()
      expect(screen.queryByText('Max Mustermann')).not.toBeInTheDocument()
      expect(screen.getByText(deFinance.bankReconciliation.emptyTitle)).toBeInTheDocument()
    })
  })

  describe('search, tab counts and open sum (AUT-1327)', () => {
    const bankUrls = () => mockFetchWithAuth.mock.calls.map(([url]) => String(url))

    it('shows tab counts and the open sum next to the list', async () => {
      renderPage()

      expect(await screen.findByTestId('bank-open-summary')).toHaveTextContent(/Offen: 5 Umsätze/)
      expect(screen.getByTestId('bank-open-summary')).toHaveTextContent(/2\.326,80/)
      expect(screen.getByRole('tab', { name: /Offen\s*5/ })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: /Zugeordnet\s*7/ })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: /Ignoriert\s*1/ })).toBeInTheDocument()
    })

    it('sends the search to list and summary and reads it from the URL on load', async () => {
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/finance/bank-reconciliation?q=huber&from=2026-11-01&to=2026-11-30']}>
            <BankReconciliationPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      await screen.findAllByText('Max Mustermann')
      expect(screen.getByRole('searchbox', { name: deFinance.bankReconciliation.filter.searchLabel })).toHaveValue('huber')
      const params = ['transactions?', 'transactions/summary?'].map((prefix) =>
        bankUrls().find((url) => url.includes(prefix)),
      )
      for (const url of params) {
        expect(url).toContain('q=huber')
        expect(url).toContain('dateFrom=2026-11-01')
        expect(url).toContain('dateTo=2026-11-30')
      }
    })
  })

  describe('multi-invoice split (AUT-1315)', () => {
    const splitTx = {
      ...TX_1,
      amount: '251.40',
      unallocated_amount: '251.40',
      allocated_amount: '0.00',
      reference_text: 'RE-2026-0006 und RE-2026-0008',
    }
    const splitSuggestions = [
      bankSuggestionFixture('inv-6', 'RE-2026-0006', '204.00'),
      bankSuggestionFixture('inv-8', 'RE-2026-0008', '47.40'),
      // Not named in the reference: the backend sets no INVOICE_NO_IN_REFERENCE reason for it.
      {
        ...bankSuggestionFixture('inv-4', 'RE-2026-0004', '90.00'),
        reasons: [{ code: 'NAME_SIMILAR', value: 'Max Mustermann' }],
      },
    ]
    const confirmCalls = () =>
      mockFetchWithAuth.mock.calls.filter(
        ([url, init]) => String(url).includes('/confirm') && (init as RequestInit | undefined)?.method === 'POST',
      )

    let confirmed = false

    function mockSplit(options: { suggestions?: unknown[] } = {}) {
      confirmed = false
      mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.startsWith('/api/bank-reconciliation/transactions?')) {
          const tx = confirmed ? { ...splitTx, status: 'MATCHED', version: 2, unallocated_amount: '0.00' } : splitTx
          return jsonResponse({ data: [tx], meta: { nextCursor: null, hasNextPage: false } })
        }
        if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
          return jsonResponse({ data: options.suggestions ?? splitSuggestions })
        }
        if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
          confirmed = true
          return jsonResponse({
            id: 'tx-1',
            status: 'MATCHED',
            version: 2,
            unallocatedAmount: '0.00',
            allocations: [
              { id: 'pay-6', invoiceId: 'inv-6', amount: '204.00' },
              { id: 'pay-8', invoiceId: 'inv-8', amount: '47.40' },
            ],
          })
        }
        if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
          return jsonResponse({ id: 'tx-1', status: 'MATCHED', version: 3, unallocatedAmount: '47.40', allocations: [] })
        }
        return jsonResponse({ error: 'Not found' }, 404)
      })
    }

    it('pre-selects the combination named in the reference, shows the running sum and confirms both in one request', async () => {
      mockSplit()
      renderPage()

      const summary = await screen.findByText(/Ausgewählt.*251,40.*von.*251,40/)
      expect(summary).toBeInTheDocument()
      expect(screen.getAllByText(deFinance.bankReconciliation.combinedBadge)).toHaveLength(2)
      expect(screen.queryByText(deFinance.bankReconciliation.topSuggestionBadge)).not.toBeInTheDocument()
      for (const index of [0, 1]) {
        const card = document.querySelector<HTMLElement>(`[data-suggestion-index="${index}"]`)!
        expect(card.querySelector('[data-reference-conflict]')).toBeNull()
      }
      expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)

      fireEvent.keyDown(document, { key: 'Enter' })
      await waitFor(() => expect(confirmCalls()).toHaveLength(1))
      const body = JSON.parse(String((confirmCalls()[0][1] as RequestInit).body)) as Record<string, unknown>
      expect(body).toMatchObject({
        expectedVersion: 1,
        allocations: [
          { invoiceId: 'inv-6', amount: '204.00' },
          { invoiceId: 'inv-8', amount: '47.40' },
        ],
      })
      expect(body).not.toHaveProperty('invoiceId')
      await waitFor(() => expect(getBankUndoEligibleEntry()).toMatchObject({ transactionId: 'tx-1' }))
      expect(getBankUndoEligibleEntry()?.allocationId).toBeUndefined()
    })

    it('offers undo per allocation after a split and sends only that allocationId', async () => {
      mockSplit()
      renderPage()
      await screen.findByText(/Ausgewählt.*251,40/)
      fireEvent.keyDown(document, { key: 'Enter' })

      await waitFor(() => expect(confirmCalls()).toHaveLength(1))
      openTab('Zugeordnet')
      expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByRole('button', { name: 'RE-2026-0006 rückgängig machen' })).toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('button', { name: 'RE-2026-0008 rückgängig machen' }))

      await waitFor(() => {
        const undoCall = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/undo'))
        expect(undoCall).toBeDefined()
        expect(JSON.parse(String((undoCall![1] as RequestInit).body))).toEqual({
          expectedVersion: 2,
          allocationId: 'pay-8',
        })
      })
    })

    it('keeps the one-invoice flow when a single suggestion is picked, and shows no sum without a combination', async () => {
      mockSplit({ suggestions: [splitSuggestions[0]] })
      renderPage()
      await screen.findByText('RE-2026-0006')
      expect(screen.queryByText(/Ausgewählt/)).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }))
      await waitFor(() => expect(confirmCalls()).toHaveLength(1))
      expect(JSON.parse(String((confirmCalls()[0][1] as RequestInit).body))).toMatchObject({ invoiceId: 'inv-6' })
    })
  })

  it('AUT-2918: card and search hit name customer and dates; opening the invoice keeps the selection', async () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
    const facts = { customerName: 'Gerhard Moser', invoiceDate: day(-30), dueDate: day(-10) }
    const base = mockFetchWithAuth.getMockImplementation()!
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse({ data: [{ ...SUGGESTIONS_TX_1.data[0], ...facts }] })
      }
      if (url.includes('/candidates?')) {
        const hit = { invoiceId: 'inv-9', invoiceNumber: 'RE-2026-0009', ...facts, dueDate: day(10) }
        return jsonResponse({ data: [{ ...hit, outstandingAmount: '300.00', suggestedAmount: '300.00' }] })
      }
      return base(url, init)
    })
    renderPage()

    const overdue = `überfällig seit ${formatIsoDateOnly(facts.dueDate)}`
    expect(await screen.findByText(overdue)).toBeInTheDocument()
    const card = document.querySelector<HTMLElement>('[data-suggestion-card="0"]')!
    expect(card).toHaveTextContent('Gerhard Moser')
    expect(card).toHaveTextContent(formatIsoDateOnly(facts.invoiceDate))

    const checkbox = screen.getByRole('checkbox', { name: /RE-2026-0042/ })
    fireEvent.click(checkbox)
    const link = screen.getByRole('link', { name: 'RE-2026-0042 in neuem Tab öffnen' })
    expect(link).toHaveAttribute('target', '_blank')
    fireEvent.click(link)
    expect(checkbox).toBeChecked()

    fireEvent.change(screen.getByRole('searchbox', { name: deFinance.bankReconciliation.manual.searchLabel }), {
      target: { value: 'Moser' },
    })
    const row = await screen.findByRole('button', { name: /RE-2026-0009/ })
    expect(row).toHaveTextContent('Gerhard Moser')
    expect(row).toHaveTextContent(formatIsoDateOnly(facts.invoiceDate))
    expect(row).toHaveTextContent(`fällig ${formatIsoDateOnly(day(10))}`)
  })

  describe('one payment for four named invoices (AUT-2916)', () => {
    const numbers = ['RE-2026-0032', 'RE-2026-0033', 'RE-2026-0050', 'RE-2026-0051']
    const suggestions = numbers.map((number, index) => bankSuggestionFixture(`inv-${index}`, number, '2346.24'))
    let confirmBodies: unknown[] = []

    function mockPayment(amount: string) {
      confirmBodies = []
      const tx = { ...TX_1, amount, unallocated_amount: amount, reference_text: numbers.join(', ') }
      mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.startsWith('/api/bank-reconciliation/transactions?')) {
          return jsonResponse({ data: [tx], meta: { nextCursor: null, hasNextPage: false } })
        }
        if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
          return jsonResponse({ data: suggestions })
        }
        if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
          confirmBodies.push(JSON.parse(String(init.body)))
          return jsonResponse({ id: 'tx-1', status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] })
        }
        return jsonResponse({ error: 'Not found' }, 404)
      })
    }

    const difference = () => document.querySelector('[data-named-difference]')

    it('shows and pre-selects all four when the sum matches, and one Enter books them', async () => {
      mockPayment('9384.96')
      renderPage()

      expect(await screen.findAllByRole('checkbox', { checked: true })).toHaveLength(4)
      expect(screen.getAllByText(deFinance.bankReconciliation.combinedBadge)).toHaveLength(4)
      expect(difference()).toBeNull()

      fireEvent.keyDown(document, { key: 'Enter' })
      await waitFor(() => expect(confirmBodies).toHaveLength(1))
      expect(confirmBodies[0]).toMatchObject({
        allocations: numbers.map((_, index) => ({ invoiceId: `inv-${index}`, amount: '2346.24' })),
      })
    })

    it.each([
      ['exceed', '9000.00', /9\.384,96.*384,96 mehr als Zahlung/],
      ['fall short of', '9500.00', /9\.384,96.*115,04 weniger als Zahlung/],
    ])('shows the difference and pre-selects nothing when the invoices %s the payment', async (_case, amount, text) => {
      mockPayment(amount)
      renderPage()

      await waitFor(() => expect(difference()).toHaveTextContent(text))
      expect(screen.getAllByRole('checkbox')).toHaveLength(4)
      expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
      expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })).toBeDisabled()
      fireEvent.keyDown(document, { key: 'Enter' })
      expect(confirmBodies).toHaveLength(0)
    })
  })

  describe('manual invoice search (AUT-1314)', () => {
    const manual = deFinance.bankReconciliation.manual
    const CANDIDATE = {
      invoiceId: 'inv-9',
      invoiceNumber: 'RE-2026-0009',
      customerName: 'Max Mustermann',
      outstandingAmount: '300.00',
      suggestedAmount: '300.00',
    }

    function mockCandidates() {
      const base = mockFetchWithAuth.getMockImplementation()!
      mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) =>
        url.includes('/candidates?') ? jsonResponse({ data: [CANDIDATE] }) : base(url, init),
      )
    }

    it('focuses the search field with / and confirms the manual pick with Enter in the amount field', async () => {
      mockCandidates()
      renderPage()
      expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()

      const search = screen.getByRole('searchbox', { name: manual.searchLabel })
      fireEvent.keyDown(document.body, { key: '/' })
      expect(search).toHaveFocus()

      fireEvent.change(search, { target: { value: '0009' } })
      fireEvent.click(await screen.findByRole('button', { name: /RE-2026-0009/ }))
      const amount = (await screen.findByLabelText(manual.amountLabel)) as HTMLInputElement
      expect(amount.value).toBe('300,00')
      fireEvent.keyDown(amount, { key: 'Enter' })

      await waitFor(() => {
        const call = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/tx-1/confirm'))
        expect(JSON.parse((call?.[1] as RequestInit).body as string)).toEqual({
          expectedVersion: 1,
          allocations: [{ invoiceId: 'inv-9', amount: '300.00' }],
          source: 'MANUAL',
        })
      })
    })

    it('WHEN a held bill is picked by hand THEN it shows the mark and is confirmed only with a note (AUT-4911)', async () => {
      const held = {
        ...CANDIDATE,
        holdNoteRequired: true,
        hold: { reason: 'GOODS_DAMAGED', note: null, until: null, held_amount: '300.00', payable_amount: '0.00' },
      }
      const base = mockFetchWithAuth.getMockImplementation()!
      mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) =>
        url.includes('/candidates?') ? jsonResponse({ data: [held] }) : base(url, init),
      )
      renderPage()
      fireEvent.change(await screen.findByRole('searchbox', { name: manual.searchLabel }), { target: { value: '0009' } })
      const row = await screen.findByRole('button', { name: /RE-2026-0009/ })
      expect(row).toHaveTextContent(deFinance.purchaseBills.hold.reasons.GOODS_DAMAGED)
      fireEvent.click(row)

      const confirm = screen.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })
      expect(confirm).toBeDisabled()
      expect(screen.getByText(deFinance.purchaseBills.payment.errors.holdNoteRequired)).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText(deFinance.purchaseBills.hold.bankNote), { target: { value: 'Lief schon' } })
      fireEvent.click(confirm)

      await waitFor(() => {
        const call = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/tx-1/confirm'))
        expect(JSON.parse((call?.[1] as RequestInit).body as string)).toMatchObject({ holdNote: 'Lief schon' })
      })
    })

    it('returns to the selected suggestion when a suggestion is picked after a manual pick', async () => {
      mockCandidates()
      renderPage()
      fireEvent.change(await screen.findByRole('searchbox', { name: manual.searchLabel }), { target: { value: '0009' } })
      fireEvent.click(await screen.findByRole('button', { name: /RE-2026-0009/ }))
      fireEvent.keyDown(document.body, { key: '2' })
      await waitFor(() => expect(screen.queryByLabelText(manual.amountLabel)).not.toBeInTheDocument())
      fireEvent.keyDown(document.body, { key: 'Enter' })
      await waitFor(() => {
        const call = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/tx-1/confirm'))
        expect(JSON.parse((call?.[1] as RequestInit).body as string)).toMatchObject({ invoiceId: 'inv-2' })
      })
    })
  })
})

describe('BankReconciliationPage bank reference and compact reasons (AUT-1100)', () => {
  const TX_WITH_BOTH = {
    ...TX_1,
    id: 'tx-both',
    reference_text: 'RE-2026-0042 zahlbar bis 20.11.',
    bank_ref: 'MREF-90042',
  }
  const TX_WITHOUT_REFERENCE = {
    ...TX_2,
    id: 'tx-without-reference',
    reference_text: null,
    bank_ref: 'MREF-90043',
  }
  const TX_WITH_EMPTY_REFERENCE = {
    ...TX_2,
    id: 'tx-empty-reference',
    reference_text: '',
    bank_ref: 'MREF-90044',
  }

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
  })

  function mockBankRows(rows: readonly Record<string, unknown>[]) {
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      const href = String(url)
      if (href.includes('/suggestions')) {
        return jsonResponse(href.includes('/tx-both/') ? SUGGESTIONS_TX_1 : { data: [] })
      }
      if (href.startsWith('/api/bank-reconciliation/transactions')) {
        return jsonResponse({ data: rows, meta: { nextCursor: null, hasNextPage: false } })
      }
      return jsonResponse({ data: [] })
    })
  }

  it('Scenario 1 (AUT-2599): list row shows reference_text once and no bank_ref chip', async () => {
    mockBankRows([TX_WITH_BOTH])
    renderPage()

    const row = await screen.findByRole('option', { name: /Max Mustermann/i })
    expect(within(row).getByText(TX_WITH_BOTH.reference_text)).toBeInTheDocument()
    expect(within(row).queryByText(/MREF-90042/)).not.toBeInTheDocument()
  })

  it('Scenario 1: selected transaction panel shows bank_ref as its own labelled field next to reference_text', async () => {
    mockBankRows([TX_WITH_BOTH])
    renderPage()

    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    const bankRefLabel = screen.getByText(new RegExp(deFinance.bankReconciliation.bankRefLabel))
    expect(bankRefLabel.closest('p')?.textContent).toContain('MREF-90042')
    expect(screen.getByText('MREF-90042')).toBeInTheDocument()
    expect(screen.getAllByText(TX_WITH_BOTH.reference_text)).toHaveLength(2)
  })

  it('Scenario 2: bank_ref stays visible when reference_text is null or empty', async () => {
    mockBankRows([TX_WITHOUT_REFERENCE, TX_WITH_EMPTY_REFERENCE])
    renderPage()

    const rows = await screen.findAllByRole('option')
    expect(rows).toHaveLength(2)
    expect(screen.getByText('MREF-90043')).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(deFinance.bankReconciliation.referenceLabel))).not.toBeInTheDocument()
  })

  it('Scenario 3: every suggestion reason renders as one short chip with the value, without sentence copy', async () => {
    mockBankRows([TX_WITH_BOTH])
    const { container } = renderPage()

    await screen.findByText('RE-2026-0042')
    const chips = Array.from(
      container.querySelectorAll('[data-suggestion-index="0"] [data-reasons] > *'),
      (chip) => chip.textContent ?? '',
    )

    expect(chips).toEqual([
      expect.stringMatching(/^Betrag\s*€\s*1\.250,50$/),
      'Rechnung RE-2026-0042',
      'IBAN •••• 4321',
      'Name Max Mustermann',
    ])
    for (const chip of chips) {
      expect(chip).not.toContain(':')
      expect(chip.split(' ')[0].length).toBeLessThanOrEqual(8)
    }
  })
})

const openTab = (name: string) =>
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })

describe('BankReconciliationPage persistent undo (AUT-1098)', () => {
  const TX_MATCHED = {
    ...TX_1,
    status: 'MATCHED' as const,
    version: 2,
  }
  const TX_IGNORED_CREDIT = {
    ...TX_2,
    status: 'IGNORED' as const,
    version: 2,
  }
  const TX_IGNORED_DEBIT = {
    ...TX_2,
    id: 'tx-debit',
    is_credit: false,
    remitter_name: 'Debit Lieferant',
    status: 'IGNORED' as const,
    version: 1,
  }

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
    vi.restoreAllMocks()
  })

  it('Scenario 1: allows undoing a confirmed allocation from the Zugeordnet tab with confirmation after toast is gone', async () => {
    let matched = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: matched ? [TX_2] : [TX_1, TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: matched ? [TX_MATCHED] : [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=IGNORED')) {
        return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(SUGGESTIONS_TX_1)
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        matched = true
        return jsonResponse({
          id: 'tx-1',
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
        matched = false
        return jsonResponse({
          id: 'tx-1',
          status: 'UNMATCHED',
          version: 3,
          unallocatedAmount: '1250.50',
          allocations: [],
        })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })

    renderPage()
    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Enter' })

    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
    })

    // Simulate toast having disappeared (and even in-memory undo entry cleared)
    clearUndoEligibleEntry()

    // Switch to Zugeordnet tab
    openTab('Zugeordnet')

    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()

    // Click persistent Undo button -> opens confirmation AlertDialog
    const undoBtn = screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })
    fireEvent.click(undoBtn)

    const confirmUndoBtn = await screen.findByRole('button', { name: 'Rückgängig machen' })
    fireEvent.click(confirmUndoBtn)

    await waitFor(() => {
      const undoCalls = mockFetchWithAuth.mock.calls.filter(
        ([url, init]) => String(url).includes('/tx-1/undo') && (init as RequestInit | undefined)?.method === 'POST',
      )
      expect(undoCalls).toHaveLength(1)
      expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
    })
  })

  it('Scenario 2: offers undo after reload on matched and credit-ignored transactions, but not on debit-ignored', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: [TX_MATCHED], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=IGNORED')) {
        const debits = url.includes('direction=DEBIT')
        return jsonResponse({ data: [debits ? TX_IGNORED_DEBIT : TX_IGNORED_CREDIT], meta: { nextCursor: null, hasNextPage: false } })
      }
      return jsonResponse({ data: [] })
    })

    renderPage()

    openTab('Zugeordnet')
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeEnabled()

    openTab('Ignoriert')
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.ignored.debits }))
    fireEvent.click(await screen.findByRole('option', { name: /Debit Lieferant/i }))
    expect(screen.queryByRole('button', { name: deFinance.bankReconciliation.actions.undo })).not.toBeInTheDocument()
  })

  it('offers undo on a debit that a person ignored (AUT-2914), unlike one skipped on import', async () => {
    const ignoredByPerson = {
      ...TX_IGNORED_DEBIT,
      ignored_reason: 'Keine Rechnung in ACP',
      ignored_by: 'buchhaltung@example.com',
      ignored_at: '2026-11-12T09:30:00.000Z',
    }
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('status=IGNORED')) {
        const debits = url.includes('direction=DEBIT')
        return jsonResponse({ data: debits ? [ignoredByPerson] : [], meta: { nextCursor: null, hasNextPage: false } })
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })

    renderPage()
    openTab('Ignoriert')
    fireEvent.click(await screen.findByRole('button', { name: deFinance.bankReconciliation.ignored.debits }))
    fireEvent.click(await screen.findByRole('option', { name: /Debit Lieferant/i }))
    expect(await screen.findByTestId('bank-ignored-detail')).toHaveTextContent('Keine Rechnung in ACP')
    expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeEnabled()
  })

  it('Scenario 3: hides undo button and Cmd+K undo action for roles without bank-reconciliation access', async () => {
    mockActiveRole = null
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: [TX_MATCHED], meta: { nextCursor: null, hasNextPage: false } })
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })

    renderPage()
    openTab('Zugeordnet')
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.bankReconciliation.actions.undo })).not.toBeInTheDocument()

    const { getSelectionPaletteSection } = await import('@/features/actions/selection-palette-store')
    const undoPaletteItem = getSelectionPaletteSection()?.items.find((item) => item.id === 'bankTransaction.undo')
    expect(undoPaletteItem).toBeUndefined()
  })

  it('Scenario 4: Cmd+K undo on an eligible matched transaction opens confirmation dialog and executes undo', async () => {
    let matched = true
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: matched ? [] : [TX_1], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: matched ? [TX_MATCHED] : [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
        matched = false
        return jsonResponse({
          id: 'tx-1',
          status: 'UNMATCHED',
          version: 3,
          unallocatedAmount: '1250.50',
          allocations: [],
        })
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })

    renderPage()
    openTab('Zugeordnet')
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()

    const { getSelectionPaletteSection } = await import('@/features/actions/selection-palette-store')
    const undoPaletteItem = getSelectionPaletteSection()?.items.find((item) => item.id === 'bankTransaction.undo')
    expect(undoPaletteItem).toBeDefined()

    act(() => {
      undoPaletteItem?.onSelect()
    })

    const confirmUndoBtn = await screen.findByRole('button', { name: 'Rückgängig machen' })
    fireEvent.click(confirmUndoBtn)

    await waitFor(() => {
      const undoCalls = mockFetchWithAuth.mock.calls.filter(
        ([url, init]) => String(url).includes('/tx-1/undo') && (init as RequestInit | undefined)?.method === 'POST',
      )
      expect(undoCalls).toHaveLength(1)
    })
  })

  it('Scenario 5: shows error and keeps matched transaction when undo fails with 409 conflict', async () => {
    const errorSpy = vi.spyOn(toast, 'error')
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: [TX_MATCHED], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
        return jsonResponse({ message: 'Version conflict' }, 409)
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })

    renderPage()
    openTab('Zugeordnet')
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig machen' }))

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith(deFinance.bankReconciliation.toast.undoFailed)
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(screen.getByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
    })
  })

  it('does not show previous status rows or actions as placeholder data while loading another tab', async () => {
    let resolveMatched: ((res: Response) => void) | undefined
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: [TX_1], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=MATCHED')) {
        return new Promise<Response>((resolve) => {
          resolveMatched = resolve
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(SUGGESTIONS_TX_1)
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })

    const { container } = renderPage()
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore })).toBeInTheDocument()

    openTab('Zugeordnet')

    await waitFor(() => {
      expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    })
    expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.bankReconciliation.actions.ignore })).not.toBeInTheDocument()

    await act(async () => {
      resolveMatched?.(jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } }))
    })

    expect(await screen.findByText(deFinance.bankReconciliation.emptyMatchedTitle)).toBeInTheDocument()
  })

  it('refreshes cached destination tab after confirm and ignore, and refreshes page one when switching onto a cached tab', async () => {
    let matched = false
    let ignored = false
    let matchedFetches = 0

    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        const rows = [
          ...(matched ? [] : [TX_1]),
          ...(ignored ? [] : [TX_2]),
        ]
        return jsonResponse({ data: rows, meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=MATCHED')) {
        matchedFetches += 1
        return jsonResponse({ data: matched ? [TX_MATCHED] : [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=IGNORED')) {
        return jsonResponse({ data: ignored ? [TX_IGNORED_CREDIT] : [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(SUGGESTIONS_TX_1)
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        matched = true
        return jsonResponse({
          id: 'tx-1',
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/ignore' && init?.method === 'POST') {
        ignored = true
        return jsonResponse({
          id: 'tx-2',
          status: 'IGNORED',
          version: 2,
          unallocatedAmount: '400.00',
          allocations: [],
        })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })

    renderPage()
    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()

    // Visit Zugeordnet and Ignoriert while empty so both caches are populated with static staleTime
    openTab('Zugeordnet')
    expect(await screen.findByText(deFinance.bankReconciliation.emptyMatchedTitle)).toBeInTheDocument()
    const matchedFetchesBeforeConfirm = matchedFetches

    openTab('Ignoriert')
    expect(await screen.findByText(deFinance.bankReconciliation.emptyIgnoredTitle)).toBeInTheDocument()

    // Return to Offen, confirm TX_1, and ignore TX_2
    openTab('Offen')
    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Enter' })

    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
    })

    await ignoreViaDialog()
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Erika Musterfrau/i })).not.toBeInTheDocument()
    })

    clearUndoEligibleEntry()

    // Switching back to Zugeordnet must show TX_MATCHED and persistent Undo (not stale empty cache)
    openTab('Zugeordnet')
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeEnabled()
    expect(matchedFetches).toBeGreaterThan(matchedFetchesBeforeConfirm)

    // Switching back to Ignoriert must show TX_IGNORED_CREDIT and persistent Undo
    openTab('Ignoriert')
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeEnabled()
  })
})

describe('BankReconciliationPage undo wording (AUT-1105)', () => {
  const TX_MATCHED = {
    ...TX_1,
    status: 'MATCHED' as const,
    version: 2,
  }
  const EMPTY_PAGE = { data: [], meta: { nextCursor: null, hasNextPage: false } }

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
    vi.restoreAllMocks()
  })

  it.each([
    ['FISCAL_PERIOD_LOCKED', 422],
    ['BANK_PERIOD_LOCKED', 422],
    ['BANK_UNDO_NOT_LATEST', 409],
    ['BANK_UNDO_INVOICE_CHANGED', 409],
  ] as const)('Scenario 1: undo refused with %s toasts the explaining copy and keeps the row matched', async (code, status) => {
    const errorSpy = vi.spyOn(toast, 'error')
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: [TX_MATCHED], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
        return jsonResponse(
          {
            statusCode: status,
            code,
            message: 'Transaction date 2026-11-10 is in a locked fiscal period.',
            lockDay: '2026-11-30',
          },
          status,
        )
      }
      return jsonResponse(EMPTY_PAGE)
    })

    renderPage()
    openTab('Zugeordnet')
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }))
    fireEvent.click(await screen.findByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }))

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith(
        code in deErrors.lockedOn
          ? deErrors.lockedOn[code as keyof typeof deErrors.lockedOn].replace('{{lockDay}}', '30.11.2026')
          : deErrors.codes[code],
      )
    })
    expect(errorSpy).not.toHaveBeenCalledWith(deFinance.bankReconciliation.toast.undoFailed)
    expect(screen.getByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it.each([
    ['an entered day is sent', '11.11.2026', { expectedVersion: 2, reversalDate: '2026-11-11' }],
    ['today is left to the server', null, { expectedVersion: 2 }],
  ] as const)('AUT-4612: undo of a match asks for the reversal date: %s', async (_case, typed, body) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-11-20T12:00:00.000Z') })
    mockFetchWithAuth.mockImplementation(async (url: string) =>
      url.includes('status=MATCHED')
        ? jsonResponse({ data: [TX_MATCHED], meta: { nextCursor: null, hasNextPage: false } })
        : jsonResponse(EMPTY_PAGE),
    )
    renderPage()
    openTab('Zugeordnet')
    await screen.findByRole('option', { name: /Max Mustermann/i })

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }))
    const field = await screen.findByLabelText(deFinance.settlement.reversalDate.label)
    expect(field).toHaveValue('20.11.2026')
    if (typed) fireEvent.change(field, { target: { value: typed } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }))

    await waitFor(() => {
      const call = mockFetchWithAuth.mock.calls.find(([url]) => String(url).endsWith('/tx-1/undo'))
      expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual(body)
    })
    vi.useRealTimers()
  })

  it('Scenario 2: fast undo after ignore toasts the ignore wording and returns the transaction to Offen', async () => {
    const successSpy = vi.spyOn(toast, 'success')
    let ignored = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: ignored ? [] : [TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=IGNORED')) {
        return jsonResponse({
          data: ignored ? [{ ...TX_2, status: 'IGNORED' as const, version: 2 }] : [],
          meta: { nextCursor: null, hasNextPage: false },
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/ignore' && init?.method === 'POST') {
        ignored = true
        return jsonResponse({
          id: 'tx-2',
          status: 'IGNORED',
          version: 2,
          unallocatedAmount: '400.00',
          allocations: [],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/undo' && init?.method === 'POST') {
        ignored = false
        return jsonResponse({
          id: 'tx-2',
          status: 'UNMATCHED',
          version: 3,
          unallocatedAmount: '400.00',
          allocations: [],
        })
      }
      return jsonResponse(EMPTY_PAGE)
    })

    renderPage()
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()

    await ignoreViaDialog()
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Erika Musterfrau/i })).not.toBeInTheDocument()
    })

    const { runLatestEligibleUndoFromShortcut } = await import('@/features/interaction/undo-eligible-entry-store')
    act(() => {
      runLatestEligibleUndoFromShortcut()
    })

    await waitFor(() => {
      expect(successSpy).toHaveBeenCalledWith('Ignorierung rückgängig gemacht.')
    })
    expect(successSpy).not.toHaveBeenCalledWith(deFinance.bankReconciliation.toast.undone)
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()
  })

  it('Scenario 3: fast undo of a match keeps the match wording and restores the row', async () => {
    const successSpy = vi.spyOn(toast, 'success')
    let matched = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: matched ? [] : [TX_1], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: matched ? [TX_MATCHED] : [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/suggestions') {
        return jsonResponse(SUGGESTIONS_TX_1)
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/confirm' && init?.method === 'POST') {
        matched = true
        return jsonResponse({
          id: 'tx-1',
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-1/undo' && init?.method === 'POST') {
        matched = false
        return jsonResponse({
          id: 'tx-1',
          status: 'UNMATCHED',
          version: 3,
          unallocatedAmount: '1250.50',
          allocations: [],
        })
      }
      return jsonResponse(EMPTY_PAGE)
    })

    renderPage()
    expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Enter' })
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
    })

    const { runLatestEligibleUndoFromShortcut } = await import('@/features/interaction/undo-eligible-entry-store')
    act(() => {
      runLatestEligibleUndoFromShortcut()
    })

    await waitFor(() => {
      expect(successSpy).toHaveBeenCalledWith(deFinance.bankReconciliation.toast.undone)
    })
    expect(await screen.findByRole('option', { name: /Max Mustermann/i })).toBeInTheDocument()
  })

  it('Scenario 4: fast undo after unmount and remount still toasts the ignore wording', async () => {
    const successSpy = vi.spyOn(toast, 'success')
    let ignored = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: ignored ? [] : [TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=IGNORED')) {
        return jsonResponse({
          data: ignored ? [{ ...TX_2, status: 'IGNORED' as const, version: 2 }] : [],
          meta: { nextCursor: null, hasNextPage: false },
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') {
        return jsonResponse({ data: [] })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/ignore' && init?.method === 'POST') {
        ignored = true
        return jsonResponse({
          id: 'tx-2',
          status: 'IGNORED',
          version: 2,
          unallocatedAmount: '400.00',
          allocations: [],
        })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/undo' && init?.method === 'POST') {
        ignored = false
        return jsonResponse({
          id: 'tx-2',
          status: 'UNMATCHED',
          version: 3,
          unallocatedAmount: '400.00',
          allocations: [],
        })
      }
      return jsonResponse(EMPTY_PAGE)
    })

    const { unmount } = renderPage()
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()

    await ignoreViaDialog()
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Erika Musterfrau/i })).not.toBeInTheDocument()
    })
    expect(getBankUndoEligibleEntry()).not.toBeNull()

    unmount()
    renderPage()
    expect(await screen.findByText(deFinance.bankReconciliation.emptyTitle)).toBeInTheDocument()

    const { runLatestEligibleUndoFromShortcut } = await import('@/features/interaction/undo-eligible-entry-store')
    act(() => {
      runLatestEligibleUndoFromShortcut()
    })

    await waitFor(() => {
      expect(successSpy).toHaveBeenCalledWith('Ignorierung rückgängig gemacht.')
    })
    expect(successSpy).not.toHaveBeenCalledWith(deFinance.bankReconciliation.toast.undone)
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()
  })
})

describe('BankReconciliationPage ignored tab (AUT-1321)', () => {
  const IGNORED_CREDIT = {
    ...TX_2,
    status: 'IGNORED' as const,
    version: 2,
    ignored_reason: 'Private Einzahlung',
    ignored_by: 'buchhaltung@example.com',
    ignored_at: '2026-11-12T09:30:00.000Z',
  }
  const SKIPPED_DEBIT = {
    ...TX_2,
    id: 'tx-skipped-debit',
    is_credit: false,
    remitter_name: 'Stadtwerke',
    status: 'IGNORED' as const,
    version: 1,
  }
  const pageOf = (data: unknown[]) => jsonResponse({ data, meta: { nextCursor: null, hasNextPage: false } })

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
  })

  it('requests credits only and shows reason, user and time in the detail', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) =>
      pageOf(url.includes('status=IGNORED') ? [IGNORED_CREDIT] : []),
    )
    renderPage()
    openTab('Ignoriert')
    const detail = await screen.findByTestId('bank-ignored-detail')
    expect(within(detail).getByText('Private Einzahlung')).toBeInTheDocument()
    expect(within(detail).getByText('buchhaltung@example.com')).toBeInTheDocument()
    expect(within(detail).getByText('12.11.2026, 10:30')).toBeInTheDocument()
    expect(screen.getByTestId('bank-ignored-row')).toHaveTextContent('Private Einzahlung')
    const ignoredCalls = mockFetchWithAuth.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('status=IGNORED'))
    expect(ignoredCalls.every((url) => url.includes('direction=CREDIT'))).toBe(true)
  })

  it('shows skipped debits in their own view with a note and no undo', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (!url.includes('status=IGNORED')) return pageOf([])
      return pageOf(url.includes('direction=DEBIT') ? [SKIPPED_DEBIT] : [IGNORED_CREDIT])
    })
    renderPage()
    openTab('Ignoriert')
    await screen.findByTestId('bank-ignored-detail')
    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.ignored.debits }))
    expect(await screen.findByTestId('bank-debit-note')).toHaveTextContent(deFinance.bankReconciliation.ignored.debitNote)
    expect(screen.queryByRole('button', { name: deFinance.bankReconciliation.actions.undo })).not.toBeInTheDocument()
  })

  it('shows the empty state when nothing was ignored', async () => {
    mockFetchWithAuth.mockImplementation(async () => pageOf([]))
    renderPage()
    openTab('Ignoriert')
    expect(await screen.findByText(deFinance.bankReconciliation.emptyIgnoredTitle)).toBeInTheDocument()
  })

  it('shows a load error when the ignored list fails', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) =>
      url.includes('status=IGNORED') ? jsonResponse({ error: 'boom' }, 500) : pageOf([]),
    )
    renderPage()
    openTab('Ignoriert')
    expect(await screen.findByText(deFinance.bankReconciliation.loadFailed)).toBeInTheDocument()
  })
})

describe('BankReconciliationPage upload errors (AUT-1323)', () => {
  const CASES = [
    ['BANK_STATEMENT_UNKNOWN_ACCOUNT', 'foreign.xml'],
    ['BANK_STATEMENT_UNSUPPORTED_FORMAT', 'export.csv'],
    ['BANK_STATEMENT_EMPTY', 'empty.xml'],
    ['BANK_STATEMENT_ACCOUNT_AMBIGUOUS', 'multi.xml'],
    ['BANK_STATEMENT_ACCOUNT_MISSING', 'no-iban.xml'],
  ] as const

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows the entry number for BANK_STATEMENT_INVALID_ENTRY', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/bank-reconciliation/imports' && init?.method === 'POST') {
        return jsonResponse({ statusCode: 400, code: 'BANK_STATEMENT_INVALID_ENTRY', entry: '3', field: 'AMOUNT' }, 400)
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })
    const errorSpy = vi.spyOn(toast, 'error')
    renderPage()
    const input = await screen.findByLabelText(deFinance.bankReconciliation.aria.uploadInput)
    fireEvent.change(input, { target: { files: [new File(['x'], 'no-ref.xml')] } })
    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        'Buchung 3: Betrag fehlt oder ist ungültig. Bitte die Datei bei der Bank prüfen.',
      ),
    )
  })

  it.each(CASES)('shows the specific message for %s', async (code, fileName) => {
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/bank-reconciliation/imports' && init?.method === 'POST') {
        return jsonResponse({ statusCode: 400, code }, 400)
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })
    const errorSpy = vi.spyOn(toast, 'error')
    renderPage()
    const input = await screen.findByLabelText(deFinance.bankReconciliation.aria.uploadInput)
    fireEvent.change(input, { target: { files: [new File(['x'], fileName)] } })

    if (code === 'BANK_STATEMENT_UNKNOWN_ACCOUNT') {
      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining(deErrors.codes[code]),
          expect.objectContaining({
            action: expect.objectContaining({ label: deFinance.bankReconciliation.openLegalEntitySettings }),
          }),
        ),
      )
    } else {
      await waitFor(() => expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining(deErrors.codes[code])))
    }
  })
})

describe('BankReconciliationPage ignore reason (AUT-1320)', () => {
  const ignoreCalls = () =>
    mockFetchWithAuth.mock.calls.filter(
      ([url, init]) => String(url).endsWith('/ignore') && (init as RequestInit | undefined)?.method === 'POST',
    )

  function mockIgnoreApi(ignoreStatus = 200) {
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: [TX_2], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=')) {
        return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url === '/api/bank-reconciliation/transactions/tx-2/suggestions') return jsonResponse({ data: [] })
      if (url === '/api/bank-reconciliation/transactions/tx-2/ignore' && init?.method === 'POST') {
        if (ignoreStatus === 0) throw new TypeError('Failed to fetch')
        if (ignoreStatus === 409) {
          return jsonResponse({ statusCode: 409, code: 'BANK_RECONCILIATION_CONFLICT', message: 'nope' }, 409)
        }
        if (ignoreStatus !== 200) return jsonResponse({ message: 'nope' }, ignoreStatus)
        return jsonResponse({ id: 'tx-2', status: 'IGNORED', version: 2, unallocatedAmount: '400.00', allocations: [] })
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })
  }

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('prefills the last saved reason in the next dialog', async () => {
    mockIgnoreApi(500)
    renderPage()
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }))
    const input = await screen.findByRole('textbox', { name: deFinance.bankReconciliation.ignoreDialog.customLabel })
    fireEvent.change(input, { target: { value: 'Schadenfall 4711-2026 Kulanz' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(ignoreCalls()).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }))
    const again = await screen.findByRole('textbox', { name: deFinance.bankReconciliation.ignoreDialog.customLabel })
    expect(again).toHaveValue('Schadenfall 4711-2026 Kulanz')
  })

  it('Enter on Abbrechen closes the dialog and sends no ignore request', async () => {
    mockIgnoreApi()
    renderPage()
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(within(dialog).getByRole('group'), { key: '1' })
    const cancel = within(dialog).getByRole('button', { name: 'Abbrechen' })
    cancel.focus()
    fireEvent.keyDown(cancel, { key: 'Enter' })
    fireEvent.click(cancel)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(ignoreCalls()).toHaveLength(0)
  })

  it('shows the ignoreFailed toast when the ignore request fails', async () => {
    const errorSpy = vi.spyOn(toast, 'error')
    mockIgnoreApi(0)
    renderPage()
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()

    await ignoreViaDialog()

    await waitFor(() => expect(ignoreCalls()).toHaveLength(1))
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith(deFinance.bankReconciliation.toast.ignoreFailed)
    })
  })

  it('does not ignore without a reason and cancel sends no request', async () => {
    mockIgnoreApi()
    renderPage()
    expect(await screen.findByRole('option', { name: /Erika Musterfrau/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }))
    const dialog = await screen.findByRole('dialog')
    const input = within(dialog).getByRole('textbox')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(within(dialog).getByRole('button', { name: deFinance.bankReconciliation.ignoreDialog.confirm })).toBeDisabled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(ignoreCalls()).toHaveLength(0)
  })
})

describe('BankReconciliationPage allocation list (AUT-1319)', () => {
  const ALLOCATIONS = [
    {
      id: 'pay-6',
      invoice_id: 'inv-6',
      invoice_number: 'RE-2026-0006',
      customer_name: 'Gerhard Moser',
      amount: '204.00',
      confirmed_by_name: 'Anna Buchhaltung',
      confirmed_at: '2026-11-10T10:15:00.000Z',
    },
    {
      id: 'pay-8',
      invoice_id: 'inv-8',
      invoice_number: 'RE-2026-0008',
      customer_name: null,
      amount: '47.40',
      confirmed_by_name: null,
      confirmed_at: '2026-11-11T08:30:00.000Z',
    },
  ]
  const TX_MATCHED = {
    ...TX_1,
    status: 'MATCHED' as const,
    version: 3,
    amount: '251.40',
    allocated_amount: '251.40',
    unallocated_amount: '0.00',
    allocations: ALLOCATIONS,
  }

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('status=MATCHED')) {
        return jsonResponse({ data: [TX_MATCHED], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('status=')) {
        return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.endsWith('/tx-1/undo') && init?.method === 'POST') {
        return jsonResponse({ id: 'tx-1', status: 'MATCHED', version: 4, unallocatedAmount: '204.00', allocations: [] })
      }
      return jsonResponse({ error: 'Not found' }, 404)
    })
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
    vi.restoreAllMocks()
  })

  it('falls back when customer and confirming user are missing', async () => {
    renderPage()
    openTab('Zugeordnet')
    const list = await screen.findByTestId('bank-allocation-list')
    const row = list.querySelector('[data-allocation-id="pay-8"]') as HTMLElement
    expect(row).toHaveTextContent(/^RE-2026-0008/)
    expect(row.textContent).toMatch(/Bestätigt am /)
    expect(row.textContent).not.toMatch(/Bestätigt von/)
  })

  it('hides row undo for roles without reconciliation rights', async () => {
    mockActiveRole = null
    renderPage()
    openTab('Zugeordnet')
    const list = await screen.findByTestId('bank-allocation-list')
    expect(within(list).queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('BankReconciliationPage focus after removal (AUT-1332)', () => {
  function mockRemovableList(txs: Array<typeof TX_1>, removeUrl: string, removeBody: Record<string, unknown>) {
    let removed = false
    mockFetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/summary')) {
        return jsonResponse({ unmatchedCount: 1, unmatchedOpenAmount: '0.00', matchedCount: 0, ignoredCount: 0 })
      }
      if (url.includes('status=UNMATCHED')) {
        return jsonResponse({ data: removed ? txs.slice(1) : txs, meta: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('/tx-1/suggestions')) return jsonResponse(SUGGESTIONS_TX_1)
      if (url.includes('/suggestions')) return jsonResponse({ data: [] })
      if (url === removeUrl && init?.method === 'POST') {
        removed = true
        return jsonResponse(removeBody)
      }
      return jsonResponse({ data: [], meta: { nextCursor: null, hasNextPage: false } })
    })
  }

  const CONFIRM_BODY = {
    id: 'tx-1',
    status: 'MATCHED',
    version: 2,
    unallocatedAmount: '0.00',
    allocations: [{ id: 'alloc-1', invoiceId: 'inv-1', amount: '1250.50' }],
  }
  const IGNORE_BODY = { id: 'tx-1', status: 'IGNORED', version: 2, unallocatedAmount: '0.00', allocations: [] }

  async function removeFocusedRow(action: 'confirm' | 'ignore') {
    const row = await screen.findByRole('option', { name: /Max Mustermann/i })
    row.focus()
    expect(document.activeElement).toBe(row)
    if (action === 'ignore') {
      fireEvent.keyDown(row, { key: 'i' })
      const input = await screen.findByRole('textbox', { name: deFinance.bankReconciliation.ignoreDialog.customLabel })
      fireEvent.change(input, { target: { value: 'Kulanz' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    } else {
      expect(await screen.findByText('RE-2026-0042')).toBeInTheDocument()
      fireEvent.keyDown(row, { key: 'Enter' })
    }
  }

  beforeEach(() => {
    mockActiveRole = 'OWNER'
    clearUndoEligibleEntry()
    mockFetchWithAuth.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearUndoEligibleEntry()
  })

  it.each([
    ['confirm', '/api/bank-reconciliation/transactions/tx-1/confirm', CONFIRM_BODY],
    ['ignore', '/api/bank-reconciliation/transactions/tx-1/ignore', IGNORE_BODY],
  ] as const)('%s on a focused row moves focus to the next transaction', async (action, url, body) => {
    mockRemovableList([TX_1, TX_2], url, body)
    renderPage()
    await removeFocusedRow(action)

    await waitFor(() => {
      const next = screen.getByRole('option', { name: /Erika Musterfrau/i })
      expect(next).toHaveAttribute('aria-selected', 'true')
      expect(document.activeElement).toBe(next)
    })
    expect(screen.queryByRole('option', { name: /Max Mustermann/i })).not.toBeInTheDocument()
  })

  it.each([
    ['confirm', '/api/bank-reconciliation/transactions/tx-1/confirm', CONFIRM_BODY],
    ['ignore', '/api/bank-reconciliation/transactions/tx-1/ignore', IGNORE_BODY],
  ] as const)('%s of the last transaction moves focus to the empty state', async (action, url, body) => {
    mockRemovableList([TX_1], url, body)
    renderPage()
    await removeFocusedRow(action)

    await waitFor(() => {
      expect(document.activeElement).toHaveAttribute('data-empty-list')
    })
  })

  it('does not pull focus back to a row when the user moved focus elsewhere before a refetch', async () => {
    mockRemovableList([TX_1, TX_2], '/unused', {})
    const { queryClient } = renderPage()
    const row = await screen.findByRole('option', { name: /Max Mustermann/i })
    row.focus()
    const other = screen.getByRole('option', { name: /Erika Musterfrau/i })
    other.focus()
    ;(document.activeElement as HTMLElement).blur()
    await act(async () => {
      await queryClient.invalidateQueries()
    })
    expect(document.activeElement).toBe(document.body)
  })
})
