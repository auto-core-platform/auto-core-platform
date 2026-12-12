import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import * as creditNoteListApi from '@/api/credit-note-list'
import deEnums from '../../../../../locales/de/enums.json'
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

const originalWidth = window.innerWidth

function setPhone(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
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
    setPhone(originalWidth)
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

  it('shows number, status, amount and reason on the phone card (AUT-1345)', () => {
    setPhone(390)
    asMock(creditNoteListApi.useCreditNoteListState).mockReturnValue({
      notes: [
        { id: 'abcdef123456', status: 'DRAFT', creditNumber: null, date: '2026-12-06', reason: 'Kulanz', totalGross: '120.00', originalInvoiceId: 'inv-7', originalInvoiceNumber: 'RE-2026-0007', customerName: 'Leitner Bau GmbH' },
      ],
      tableProps: { pageCount: 1, isLoading: false },
    })
    renderPage()

    const row = document.querySelector('[data-table-list] li') as HTMLElement
    expect(row).toHaveTextContent('Entwurf zu RE-2026-0007 · Leitner Bau GmbH')
    expect(row).not.toHaveTextContent('abcdef12')
    expect(row).toHaveTextContent('Kulanz')
    expect(row).toHaveTextContent('120,00')
    expect(within(row).getByText(deEnums.status.DRAFT)).toBeInTheDocument()
  })

  it('AUT-1343: WHEN a draft has no invoice number THEN the plain draft label shows, never an id fragment', () => {
    asMock(creditNoteListApi.useCreditNoteListState).mockReturnValue({
      notes: [
        { id: 'abcdef123456', status: 'DRAFT', creditNumber: null, date: '2026-12-06', reason: 'Kulanz', totalGross: '120.00', originalInvoiceId: 'inv-7', originalInvoiceNumber: null, customerName: null },
      ],
      tableProps: { pageCount: 1, isLoading: false },
    })
    renderPage()

    expect(screen.getAllByText('Entwurf').length).toBeGreaterThan(0)
    expect(document.body).not.toHaveTextContent('abcdef12')
  })

  it('WHEN the page opens THEN the status chips show the open draft count and none is pressed', () => {
    renderPage()

    expect(screen.getByTestId('status-quick-filter-DRAFT')).toHaveTextContent('Entwurf (2)')
    expect(screen.getByTestId('status-quick-filter-FINALIZED')).toHaveTextContent(/^Abgeschlossen$/)
    expect(screen.getByTestId('status-quick-filter-VOID')).toHaveTextContent(/^Ungültig$/)
    expect(screen.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'false')
  })
})
