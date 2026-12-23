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
