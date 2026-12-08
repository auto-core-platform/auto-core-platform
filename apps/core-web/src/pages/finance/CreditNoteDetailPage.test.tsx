import { todayInputValue } from '@/lib/date-utils'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import CreditNoteDetailPage from './CreditNoteDetailPage'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { Invoice } from '@/api/types'
import * as creditNotesApi from '@/api/useCreditNotes'
import * as salesApi from '@/api/sales'
import { triggerBlobDownload } from '@/lib/download'
import deFinance from '../../../../../locales/de/finance.json'

const mockPostPdfDownload = vi.fn()
let mockActiveRole: 'OWNER' | 'SALES' = 'OWNER'

vi.mock('@/api/useCreditNotes')
vi.mock('@/api/sales')
vi.mock('@/lib/download', () => ({
  triggerBlobDownload: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockActiveRole) }))
vi.mock('@/hooks/usePdfDownload', () => ({
  usePdfDownload: () => ({
    download: mockPostPdfDownload,
    isLoading: false,
    isDownloading: false,
  }),
}))
vi.mock('@/hooks/useDebouncedAutoSave', () => ({
  useDebouncedAutoSave: () => ({
    saveStatus: 'idle',
    triggerAutoSave: vi.fn(),
    clearPendingSave: vi.fn(),
    abortInFlightSave: vi.fn(),
  }),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const lineItemId = 'inv-line-1'
const lineDescription = 'Brake pads front'

function makeCreditNote(
  overrides: Partial<CreditNoteResponseDto> = {},
): CreditNoteResponseDto {
  return {
    id: 'cn-1',
    originalInvoiceId: 'inv-1',
    status: 'DRAFT',
    creditNumber: null,
    date: '2026-03-01',
    reason: 'Pricing correction',
    version: 1,
    totalNet: '50.00',
    totalTax: '9.50',
    totalGross: '59.50',
    items: [
      {
        id: 'cn-item-1',
        originalInvoiceItemId: lineItemId,
        quantity: '1',
        snapshot: null,
      },
    ],
    remainingLines: [
      {
        originalItemId: lineItemId,
        remainingQuantity: '2',
        remainingNet: '100.00',
        remainingTax: '19.00',
        remainingGross: '119.00',
      },
    ],
    ...overrides,
  }
}

function makeInvoice(): Invoice {
  return {
    id: 'inv-1',
    status: 'FINALIZED',
    customer_id: 'cust-1',
    customer: {
      id: 'cust-1',
      type: 'PRIVATE',
      first_name: 'Test',
      last_name: 'Customer',
      email: 'test@example.com',
    },
    date: '2026-02-01T00:00:00.000Z',
    due_date: '2026-02-15T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '19.00',
    total_gross: '119.00',
    items: [
      {
        id: lineItemId,
        description: lineDescription,
        quantity: '2',
        unit_price: '50.00',
        tax_rate: 19,
      },
    ],
    invoice_number: 'RE-2026-0001',
  }
}

function renderPage(
  creditNote: CreditNoteResponseDto = makeCreditNote(),
  query: Record<string, unknown> = { data: creditNote, isLoading: false, isError: false, error: null },
  invoice: Invoice = makeInvoice(),
) {
  asMock(creditNotesApi.useCreditNote).mockReturnValue(query)
  asMock(creditNotesApi.useUpdateCreditNoteDraft).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  })
  asMock(creditNotesApi.useFinalizeCreditNote).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  })
  asMock(creditNotesApi.useVoidCreditNote).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  })
  asMock(salesApi.useInvoice).mockReturnValue({
    data: invoice,
    isLoading: false,
    isError: false,
    error: null,
  })

  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/finance/credit-notes/cn-1']}>
        <Routes>
          <Route path="/finance/credit-notes/:id" element={<CreditNoteDetailPage />} />
        </Routes>
          <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('CreditNoteDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('labels each credited quantity input for assistive technology', () => {
    renderPage()

    const quantityInput = screen.getByLabelText(
      deFinance.creditNotes.quantityInputAria.replace('{{description}}', lineDescription),
    )
    expect(quantityInput).toHaveAttribute('id', `credit-line-quantity-${lineItemId}`)
  })

  it('AUT-1347: WHEN lines carry a snapshot THEN unit price, VAT and line amount are shown and the customer links', () => {
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        items: [
          {
            id: 'cn-item-1',
            originalInvoiceItemId: lineItemId,
            quantity: '0.25',
            snapshot: { unit_price: '890.00', tax_rate: '20.00', net: '222.50' } as unknown as Record<string, never>,
          },
        ],
      }),
    )

    const row = screen.getByRole('row', { name: new RegExp(lineDescription) })
    expect(row).toHaveTextContent('890,00')
    expect(row).toHaveTextContent('20%')
    expect(row).toHaveTextContent('222,50')
    expect(screen.getByRole('link', { name: 'Test Customer' })).toHaveAttribute('href', '/customers/cust-1')
  })

  it('AUT-1347: WHEN the loaded invoice has no customer THEN the page renders without a customer row', () => {
    renderPage(makeCreditNote(), undefined, { ...makeInvoice(), customer: undefined } as unknown as Invoice)

    expect(screen.getByText(lineDescription)).toBeInTheDocument()
    expect(screen.queryByText(deFinance.creditNotes.detail.customer)).toBeNull()
  })

  it('AUT-1347: WHEN a line has no snapshot THEN placeholders are shown instead of amounts', () => {
    renderPage()

    const row = screen.getByRole('row', { name: new RegExp(lineDescription) })
    expect(row).not.toHaveTextContent('%')
  })

  it('AUT-1336: WHEN the draft date field is shown THEN it cannot be set after today', () => {
    renderPage()

    const dateInput = screen.getByLabelText(deFinance.columns.date)
    expect(dateInput).toHaveAttribute('max', todayInputValue())
  })

  it('AUT-1336: WHEN a future date is typed into the draft THEN a field hint is shown', () => {
    renderPage()

    const dateInput = screen.getByLabelText(deFinance.columns.date)
    expect(screen.queryByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeNull()
    fireEvent.change(dateInput, { target: { value: '2999-06-01' } })

    expect(screen.getByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeVisible()
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
  })

  // Regression: the loading state was a bare text block instead of a skeleton.
  it('WHEN the credit note is loading THEN a Skeleton is shown instead of the loading text', async () => {
    const { container } = renderPage(undefined, { data: undefined, isLoading: true, isError: false, error: null })

    expect(await screen.findByRole('status')).toHaveTextContent(deFinance.creditNotes.detail.loading)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  // Regression: the missing credit note was a bare muted text block, not the shared Empty.
  it('WHEN the credit note does not exist THEN the shared Empty is shown with the German text', () => {
    const { container } = renderPage(undefined, { data: undefined, isLoading: false, isError: true, error: null })

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(deFinance.creditNotes.detail.notFound)
  })
})

describe('CreditNoteDetailPage PDF for SALES (AUT-911)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockActiveRole = 'SALES'
    asMock(salesApi.useInvoice).mockReturnValue({
      data: makeInvoice(),
      isLoading: false,
      isError: false,
      error: null,
    })
    asMock(creditNotesApi.useUpdateCreditNoteDraft).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    asMock(creditNotesApi.useFinalizeCreditNote).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    asMock(creditNotesApi.useVoidCreditNote).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
    mockActiveRole = 'OWNER'
  })

  it('downloads an already-generated PDF over GET only and never POSTs', async () => {
    const blob = new Blob(['pdf'], { type: 'application/pdf' })
    asMock(creditNotesApi.downloadCreditNotePdf).mockResolvedValue(blob)
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        creditNumber: 'CN-2026-0001',
        pdfGeneratedAt: '2026-03-02T00:00:00.000Z',
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.print }))

    await waitFor(() =>
      expect(creditNotesApi.downloadCreditNotePdf).toHaveBeenCalledWith('cn-1', {
        poll: false,
      }),
    )
    expect(triggerBlobDownload).toHaveBeenCalledWith(
      blob,
      'credit_note_cn_2026_0001.pdf',
    )
    expect(mockPostPdfDownload).not.toHaveBeenCalled()
  })

  it('hides Print and shows a short hint when no PDF was generated yet', () => {
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        creditNumber: 'CN-2026-0001',
        pdfGeneratedAt: null,
      }),
    )

    expect(
      screen.queryByRole('button', { name: deFinance.actions.print }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(deFinance.creditNotes.detail.pdfNotGeneratedHint),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.creditNotes.detail.finalizedHint),
    ).not.toBeInTheDocument()
    expect(mockPostPdfDownload).not.toHaveBeenCalled()
  })

  it('shows no write actions and omits the read-only draft hint on a draft', () => {
    renderPage(makeCreditNote({ status: 'DRAFT' }))

    expect(
      screen.queryByRole('button', { name: deFinance.actions.finalize }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: deFinance.actions.void }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.creditNotes.detail.draftEditHint),
    ).not.toBeInTheDocument()
  })
})
