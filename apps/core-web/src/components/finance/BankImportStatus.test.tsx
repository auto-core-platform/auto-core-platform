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

function renderStatus() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <BankImportStatus />
    </QueryClientProvider>,
  )
}

describe('BankImportStatus (AUT-1326)', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset()
  })
  afterEach(cleanup)

  it('shows the latest statement per account with booked-until, uploader and gap warning', async () => {
    mockFetchWithAuth.mockResolvedValue(json(account([{ from: '2026-11-05', to: '2026-11-11' }])))
    renderStatus()

    const row = await screen.findByTestId('bank-import-account')
    expect(row).toHaveTextContent(`${deFinance.bankReconciliation.imports.last}: AT61…3201`)
    expect(row).toHaveTextContent('Buchungen bis 05.12.2026')
    expect(row).toHaveTextContent('Anna Buchhalterin')
    expect(screen.getByTestId('bank-import-gap')).toHaveTextContent(deFinance.bankReconciliation.imports.gapHint)
    expect(screen.getByTestId('bank-import-gap')).toHaveTextContent('05.11.2026 – 11.11.2026')
  })

  it('shows no gap warning when the periods are contiguous', async () => {
    mockFetchWithAuth.mockResolvedValue(json(account([])))
    renderStatus()
    await screen.findByTestId('bank-import-account')
    expect(screen.queryByTestId('bank-import-gap')).toBeNull()
  })

  it('shows the empty state without any import', async () => {
    mockFetchWithAuth.mockResolvedValue(json({ data: [] }))
    renderStatus()
    expect(await screen.findByText(deFinance.bankReconciliation.imports.empty)).toBeInTheDocument()
  })

  it('shows an error with retry when loading fails', async () => {
    mockFetchWithAuth.mockResolvedValueOnce(json({ message: 'boom' }, 500))
    renderStatus()
    expect(await screen.findByText(deFinance.bankReconciliation.imports.loadFailed)).toBeInTheDocument()

    mockFetchWithAuth.mockResolvedValue(json(account([])))
    fireEvent.click(screen.getByRole('button', { name: deFinance.bankReconciliation.imports.retry }))
    expect(await screen.findByTestId('bank-import-account')).toBeInTheDocument()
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
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      expect.stringContaining(`receiving_iban=${IBAN}`),
      expect.anything(),
    )

    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.bankReconciliation.imports.loadMore }))
    await waitFor(() => expect(within(dialog).getAllByTestId('bank-import-history-item')).toHaveLength(2))
  })

  it('shortIban keeps the first and last four characters', () => {
    expect(shortIban(IBAN)).toBe('AT61…3201')
  })
})
