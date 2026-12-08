import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import * as creditNoteListApi from '@/api/credit-note-list'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import CreditNotesPage from './CreditNotesPage'

registerGermanUiForTests()

vi.mock('@/api/useCreditNotes')
vi.mock('@/api/credit-note-list')

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

function renderPage(entry: string = APP_ROUTE_PATHS.creditNotes) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path={APP_ROUTE_PATHS.creditNotes} element={<CreditNotesPage />} />
          <Route path={APP_ROUTE_PATHS.salesInvoices} element={<div>Sales invoices list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('CreditNotesPage', () => {
  beforeEach(() => {
    asMock(creditNoteListApi.useCreditNoteListState).mockReturnValue({
      notes: [],
      tableProps: { pageCount: 1, isLoading: false },
    })
    asMock(creditNoteListApi.useCreditNoteDraftCount).mockReturnValue(2)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('navigates to the sales invoices list from Open Sales Invoices (AUT-310)', () => {
    renderPage()

    fireEvent.click(
      screen.getByRole('link', { name: deFinance.creditNotes.list.openSalesInvoices }),
    )

    expect(screen.getByText('Sales invoices list')).toBeInTheDocument()
  })

  it('WHEN the page opens THEN the status chips show the open draft count and none is pressed', () => {
    renderPage()

    expect(screen.getByTestId('status-quick-filter-DRAFT')).toHaveTextContent('Entwurf (2)')
    expect(screen.getByTestId('status-quick-filter-FINALIZED')).toHaveTextContent(/^Abgeschlossen$/)
    expect(screen.getByTestId('status-quick-filter-VOID')).toHaveTextContent(/^Ungültig$/)
    expect(screen.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'false')
  })

  it('WHEN a status chip is clicked THEN it is pressed and the list state gets the status; a second click clears it', () => {
    renderPage()

    fireEvent.click(screen.getByTestId('status-quick-filter-DRAFT'))
    expect(screen.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'true')
    const withStatus = asMock(creditNoteListApi.useCreditNoteListState).mock.calls.at(-1)?.[0] as {
      filters: { field: string; value: string }[]
    }
    expect(withStatus.filters).toEqual([{ field: 'status', value: 'DRAFT' }])

    fireEvent.click(screen.getByTestId('status-quick-filter-DRAFT'))
    expect(screen.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'false')
  })

  it('WHEN the URL carries filter_status=VOID THEN that chip is pressed', () => {
    renderPage(`${APP_ROUTE_PATHS.creditNotes}?filter_status=VOID`)

    expect(screen.getByTestId('status-quick-filter-VOID')).toHaveAttribute('aria-pressed', 'true')
  })
})
