import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import { BankImportStatus, shortIban } from './BankImportStatus'

registerGermanUiForTests()

const mockFetchWithAuth = vi.fn()

vi.mock('@/api/client', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
}))

const IBAN = 'AT611904300234573201'

const LAST_IMPORT = {
  id: 'imp-2',
  legal_entity_id: 'le-1',
  receiving_iban: IBAN,
  file_name: 'auszug-dezember.xml',
  statement_id: 'STMT-2',
  uploaded_by: 'Anna Buchhalterin',
  imported_count: 4,
  duplicate_count: 1,
  skipped_zero_count: 0,
  rejected_future_count: 0,
  skipped_pending_count: 1,
  warnings: [],
  total_entries: 5,
  booking_from: '2026-12-01',
  booking_to: '2026-12-05',
  createdAt: '2026-12-07T09:30:00.000Z',
}

function account(gaps: Array<{ from: string; to: string }>) {
  return {
    data: [
      {
        legal_entity_id: 'le-1',
        receiving_iban: IBAN,
        last_import: LAST_IMPORT,
        booked_until: '2026-12-05',
        gaps,
        balance_issues: [],
      },
    ],
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function renderStatus(collapsible = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <BankImportStatus collapsible={collapsible} />
    </QueryClientProvider>,
  )
}

describe('BankImportStatus (AUT-1326)', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset()
  })
  afterEach(cleanup)

  it('shows no gap warning when the periods are contiguous', async () => {
    mockFetchWithAuth.mockResolvedValue(json(account([])))
    renderStatus()
    await screen.findByTestId('bank-import-account')
    expect(screen.queryByTestId('bank-import-gap')).toBeNull()
  })

  it('opens the history drawer with period, counts and uploader and pages with the cursor', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url === '/api/bank-reconciliation/imports/accounts') return json(account([]))
      if (url.includes('cursor=next-1')) {
        return json({
          data: [{ ...LAST_IMPORT, id: 'imp-1', booking_from: '2026-11-02', booking_to: '2026-11-04' }],
          meta: { nextCursor: null, hasNextPage: false, limit: 20 },
        })
      }
      return json({ data: [LAST_IMPORT], meta: { nextCursor: 'next-1', hasNextPage: true, limit: 20 } })
    })
    renderStatus()
    await screen.findByTestId('bank-import-account')

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.imports.history }))
    const dialog = await screen.findByRole('dialog')
    const items = await within(dialog).findAllByTestId('bank-import-history-item')
    expect(items[0]).toHaveTextContent('01.12.2026 – 05.12.2026')
    expect(items[0]).toHaveTextContent('4 neu, 1 Duplikate')
    expect(items[0]).toHaveTextContent('1 Vormerkung nicht übernommen')
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      expect.stringContaining(`receiving_iban=${IBAN}`),
      expect.anything(),
    )

    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.bankReconciliation.imports.loadMore }))
    await waitFor(() => expect(within(dialog).getAllByTestId('bank-import-history-item')).toHaveLength(2))
  })

  it('shows both balances per statement, the difference and a missing statement (AUT-2926)', async () => {
    const withBalances = {
      ...LAST_IMPORT,
      opening_balance: '1000.00',
      closing_balance: '5000.00',
      balance_difference: '3900.00',
      balance_break: '200.00',
    }
    mockFetchWithAuth.mockImplementation(async (url: string) => {
      if (url === '/api/bank-reconciliation/imports/accounts') {
        const data = account([]).data[0]
        const period = { import_id: 'imp-2', booking_from: '2026-12-01', booking_to: '2026-12-05' }
        return json({
          data: [
            {
              ...data,
              balance_issues: [
                { ...period, kind: 'DIFFERENCE', amount: '3900.00' },
                { ...period, kind: 'MISSING_STATEMENT', amount: '200.00' },
              ],
            },
          ],
        })
      }
      return json({ data: [withBalances], meta: { nextCursor: null, hasNextPage: false, limit: 20 } })
    })
    renderStatus()
    const issues = await screen.findByTestId('bank-import-balance-issue')
    expect(issues).toHaveTextContent(/Auszug ab 01\.12\.2026: Differenz\s€\s?3\.900,00/)
    expect(issues).toHaveTextContent(/Auszug fehlt vor 01\.12\.2026/)

    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.imports.history }))
    const item = await within(await screen.findByRole('dialog')).findByTestId('bank-import-history-item')
    expect(item).toHaveTextContent(/Anfangssaldo\s€?\s?1\.000,00/)
    expect(item).toHaveTextContent(/Endsaldo\s€?\s?5\.000,00/)
    expect(item).toHaveTextContent(/Differenz im Auszug/)
    expect(item).toHaveTextContent(/Auszug fehlt \(Differenz/)
  })

  it('looks as before for a statement without balances (AUT-2926)', async () => {
    mockFetchWithAuth.mockImplementation(async (url: string) =>
      url === '/api/bank-reconciliation/imports/accounts'
        ? json(account([]))
        : json({ data: [LAST_IMPORT], meta: { nextCursor: null, hasNextPage: false, limit: 20 } }),
    )
    renderStatus()
    await screen.findByTestId('bank-import-account')
    expect(screen.queryByTestId('bank-import-balance-issue')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.imports.history }))
    const item = await within(await screen.findByRole('dialog')).findByTestId('bank-import-history-item')
    expect(item).not.toHaveTextContent(/saldo|Differenz|fehlt/)
  })

  it('collapsed: one line with the oldest booking day and a gap marker, rows open on click', async () => {
    const { data } = account([{ from: '2026-11-05', to: '2026-11-30' }])
    mockFetchWithAuth.mockResolvedValue(
      json({ data: [...data, { ...data[0], receiving_iban: 'AT022050302101023600', booked_until: '2026-11-04', gaps: [] }] }),
    )
    renderStatus(true)
    const summary = await screen.findByTestId('bank-import-summary')
    expect(summary).toHaveTextContent('Stand 04.11.2026 · 2 Konten')
    expect(summary).toHaveTextContent(deFinance.bankReconciliation.imports.gapShort)
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByTestId('bank-import-account')[0]).not.toBeVisible()

    fireEvent.click(summary)
    expect(screen.getAllByTestId('bank-import-account')[0]).toBeVisible()
  })

  it('collapsed: the line marks a balance issue while the rows are closed (AUT-2926)', async () => {
    const data = account([]).data[0]
    const issue = { import_id: 'imp-2', kind: 'DIFFERENCE', booking_from: '2026-12-01', booking_to: '2026-12-05', amount: '3900.00' }
    mockFetchWithAuth.mockResolvedValue(json({ data: [{ ...data, balance_issues: [issue] }] }))
    renderStatus(true)
    const summary = await screen.findByTestId('bank-import-summary')
    expect(summary).toHaveTextContent(deFinance.bankReconciliation.imports.balanceShort)
    expect(screen.getByTestId('bank-import-balance-issue')).not.toBeVisible()
  })

  it('collapsed: without booking days and gaps the line says so', async () => {
    const { data } = account([])
    mockFetchWithAuth.mockResolvedValue(json({ data: [{ ...data[0], booked_until: null }] }))
    renderStatus(true)
    const summary = await screen.findByTestId('bank-import-summary')
    expect(summary).toHaveTextContent(`${deFinance.bankReconciliation.imports.noEntries} · 1 Konto`)
    expect(summary).not.toHaveTextContent(deFinance.bankReconciliation.imports.gapShort)
  })

  it('shortIban keeps the first and last four characters', () => {
    expect(shortIban(IBAN)).toBe('AT61…3201')
  })
})
