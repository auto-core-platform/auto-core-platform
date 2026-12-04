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

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[APP_ROUTE_PATHS.creditNotes]}>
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
})
