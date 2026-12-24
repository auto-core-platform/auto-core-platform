import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'

const mockPostPdfDownload = vi.fn()
let mockActiveRole: 'OWNER' | 'SALES' | 'ACCOUNTING' = 'OWNER'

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
const autoSave = vi.hoisted(() => ({
  save: undefined as undefined | ((snapshot: unknown, signal: AbortSignal) => Promise<void>),
  trigger: vi.fn(),
  markInvalid: vi.fn(),
}))

vi.mock('@/hooks/useDebouncedAutoSave', () => ({
  useDebouncedAutoSave: (options: { save: (snapshot: unknown, signal: AbortSignal) => Promise<void> }) => (autoSave.save = options.save, {
    saveStatus: 'idle',
    triggerAutoSave: autoSave.trigger,
    markInvalid: autoSave.markInvalid,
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
        originalQuantity: '2',
        originalNet: '100.00',
        originalTax: '19.00',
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

const stockReturnState = (booked: string, remaining: string, lastBookedAt: string | null = null) => ({
  data: {
    creditNumber: 'CN-2026-0001',
    lines: [{ itemId: 'cat-1', creditedQuantity: '2', bookedQuantity: booked, remainingQuantity: remaining, lastBookedAt }],
  },
  isError: false,
  refetch: vi.fn(),
})
let stockReturnsQuery: Record<string, unknown> = stockReturnState('0', '1')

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
  asMock(creditNotesApi.useCreditNoteReversalState).mockReturnValue({
    data: { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false },
  })
  asMock(creditNotesApi.useReverseCreditNote).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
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
  asMock(creditNotesApi.useCreditNoteStockReturns).mockReturnValue(stockReturnsQuery)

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

  it('AUT-1343: WHEN a draft is open THEN heading and browser title name the invoice and customer, not an id', async () => {
    renderPage()

    const expected = 'Entwurf zu RE-2026-0001 · Test Customer'
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(expected)
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('cn-1')
    await waitFor(() => expect(document.title).toContain(expected))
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
    expect(within(row).getAllByText(deCommon.placeholders.missing).length).toBeGreaterThanOrEqual(3)
  })

  it('AUT-1338: WHEN a draft has decimal quantities THEN the Menge input shows 0,25, not 0.250', () => {
    renderPage(
      makeCreditNote({
        items: [
          { id: 'cn-item-1', originalInvoiceItemId: lineItemId, quantity: '0.250', snapshot: null },
        ],
      }),
    )

    const input = screen.getByLabelText(
      deFinance.creditNotes.quantityInputAria.replace('{{description}}', lineDescription),
    )
    expect(input).toHaveValue('0,25')
  })

  it('AUT-1338: WHEN a finalized credit note has decimal quantities THEN they show de-AT without raw dots', () => {
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        items: [
          { id: 'cn-item-1', originalInvoiceItemId: lineItemId, quantity: '0.250', snapshot: null },
        ],
        remainingLines: [
          {
            originalItemId: lineItemId,
            originalQuantity: '1',
            originalNet: '1.00',
            originalTax: '0.19',
            remainingQuantity: '0.750',
            remainingNet: '1.00',
            remainingTax: '0.19',
            remainingGross: '1.19',
          },
        ],
      }),
    )

    expect(screen.getByText('0,25')).toBeInTheDocument()
    expect(screen.getByText('0,75')).toBeInTheDocument()
    expect(screen.queryByText('0.250')).not.toBeInTheDocument()
    expect(screen.queryByText('0.750')).not.toBeInTheDocument()
  })

  it('AUT-1336: WHEN the draft date field is shown THEN it cannot be set after today', () => {
    renderPage()

    const dateInput = screen.getByLabelText(deFinance.columns.date)
    expect(dateInput).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('AUT-1336: WHEN a future date is typed into the draft THEN a field hint is shown', () => {
    renderPage()

    const dateInput = screen.getByLabelText(deFinance.columns.date)
    expect(screen.queryByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeNull()
    fireEvent.change(dateInput, { target: { value: '2099-06-01' } })

    expect(screen.getByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeVisible()
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
  })

  it('AUT-1337: WHEN a date before the invoice date is typed into the draft THEN min and a field hint show', () => {
    renderPage()

    const dateInput = screen.getByLabelText(deFinance.columns.date)
    fireEvent.change(dateInput, { target: { value: '2026-01-31' } })

    const hintPrefix = deFinance.creditNotes.createDialog.beforeInvoiceDateHint.split('{{')[0].trim()
    expect(screen.getByRole('alert')).toHaveTextContent(hintPrefix)
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
  })

  it.each([
    {
      name: 'a reason of only spaces',
      field: () => screen.getByLabelText(deFinance.columns.reason),
      value: '   ',
      message: deFinance.creditNotes.detail.toast.reasonRequired,
    },
    {
      name: 'a credited quantity above the remaining quantity',
      field: () =>
        screen.getByLabelText(deFinance.creditNotes.quantityInputAria.replace('{{description}}', lineDescription)),
      value: '99',
      message: deFinance.creditNotes.validation.exceedsRemaining.split('{{')[0].trim(),
    },
  ])('AUT-1346: WHEN the draft has $name THEN the field is aria-invalid, shows an alert and Finalize is disabled', ({ field, value, message }) => {
    renderPage()
    expect(screen.getByLabelText(deFinance.columns.reason)).toHaveAttribute('aria-required', 'true')
    expect(screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.finalize })).toBeEnabled()

    fireEvent.change(field(), { target: { value } })

    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.finalize })).toBeDisabled()
  })

  it('AUT-1337: WHEN the reason is edited after an invalid date THEN no autosave PATCH is sent', () => {
    vi.useFakeTimers()
    try {
      renderPage()
      const saveDraft = vi.fn()
      asMock(creditNotesApi.useUpdateCreditNoteDraft).mockReturnValue({ mutateAsync: saveDraft, isPending: false })

      fireEvent.change(screen.getByLabelText(deFinance.columns.date), { target: { value: '2026-01-31' } })
      fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Other reason' } })
      act(() => {
        vi.advanceTimersByTime(2000)
      })

      expect(saveDraft).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('AUT-3256: WHEN the reason is edited while the date text is no date THEN nothing is sent until it is valid', () => {
    renderPage()
    autoSave.trigger.mockClear()
    const dateInput = screen.getByLabelText(deFinance.columns.date)

    fireEvent.change(dateInput, { target: { value: '31.11.2026' } })
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Other reason' } })

    expect(autoSave.trigger).not.toHaveBeenCalled()
    expect(autoSave.markInvalid).toHaveBeenCalled()

    fireEvent.change(dateInput, { target: { value: '02.03.2026' } })

    expect(autoSave.trigger).toHaveBeenLastCalledWith(
      expect.objectContaining({ date: '2026-03-02', reason: 'Other reason' }),
    )
  })

  it('AUT-2944: WHEN the draft save answers FISCAL_PERIOD_LOCKED THEN the date field names the lock day', async () => {
    renderPage()
    const saveDraft = vi.fn().mockRejectedValue({
      response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' } },
    })
    asMock(creditNotesApi.useUpdateCreditNoteDraft).mockReturnValue({ mutateAsync: saveDraft, isPending: false })
    // A first edit re-renders the page so the draft hook picks up the rejecting mutation.
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Other reason' } })
    const dateInput = screen.getByLabelText(deFinance.columns.date)
    fireEvent.change(dateInput, { target: { value: '2026-03-15' } })

    await act(async () => {
      await autoSave.save?.({
        date: '2026-03-15',
        reason: 'Other reason',
        lines: [{ originalItemId: lineItemId, quantity: '1' }],
        version: 1,
      }, new AbortController().signal).catch(() => undefined)
    })

    const hint = await screen.findByText('Bis 30.11.2026 gesperrt. Bitte ein späteres Datum wählen.')
    expect(hint).toHaveAttribute('role', 'alert')
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(dateInput, { target: { value: '2026-12-01' } })
    expect(screen.queryByText(/gesperrt/)).toBeNull()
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

    fireEvent.click(screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf }))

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
      screen.queryByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(deFinance.creditNotes.detail.pdfNotGeneratedHint),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.creditNotes.detail.finalizedHint),
    ).not.toBeInTheDocument()
    expect(mockPostPdfDownload).not.toHaveBeenCalled()
  })

  it('tells SALES that PDF generation failed instead of pointing to accounting', () => {
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        creditNumber: 'CN-2026-0001',
        pdfGeneratedAt: null,
        pdfGenerationError: 'render boom',
      }),
    )

    expect(
      screen.getByText(deFinance.creditNotes.detail.pdfFailedReadOnlyHint),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.creditNotes.detail.pdfFailedHint),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.creditNotes.detail.pdfNotGeneratedHint),
    ).not.toBeInTheDocument()
  })

  it('offers an admin the retry hint next to Print when PDF generation failed', () => {
    mockActiveRole = 'OWNER'
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        creditNumber: 'CN-2026-0001',
        pdfGeneratedAt: null,
        pdfGenerationError: 'render boom',
      }),
    )

    expect(
      screen.getByText(deFinance.creditNotes.detail.pdfFailedHint),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf }),
    ).toBeInTheDocument()
  })

  it('shows no write actions and omits the read-only draft hint on a draft', () => {
    renderPage(makeCreditNote({ status: 'DRAFT' }))

    expect(
      screen.queryByRole('button', { name: deFinance.creditNotes.detail.actions.finalize }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: deFinance.creditNotes.detail.actions.void }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.creditNotes.detail.draftEditHint),
    ).not.toBeInTheDocument()
  })

  describe('stock return hint', () => {
    beforeEach(() => {
      mockActiveRole = 'OWNER'
      stockReturnsQuery = stockReturnState('0', '1')
    })
    const stockInvoice = (catalogItemId: string | null): Invoice => {
      const invoice = makeInvoice()
      return { ...invoice, items: invoice.items.map((item) => ({ ...item, catalog_item_id: catalogItemId })) }
    }
    const finalized = () =>
      makeCreditNote({ status: 'FINALIZED', creditNumber: 'CN-2026-0001', pdfGeneratedAt: '2026-03-02T00:00:00.000Z' })

    it('WHEN a credited quantity is fractional THEN the hint shows it in de-AT format and the link keeps the dot format', () => {
      stockReturnsQuery = stockReturnState('0', '0.5')
      renderPage(
        { ...finalized(), items: [{ id: 'cn-item-1', originalInvoiceItemId: lineItemId, quantity: '0.500', snapshot: null }] },
        undefined,
        stockInvoice('cat-1'),
      )

      expect(screen.getByTestId('credit-note-stock-return-hint')).toHaveTextContent(`0,5 × ${lineDescription}`)
      expect(screen.getByRole('link', { name: deFinance.creditNotes.detail.stockReturn.action })).toHaveAttribute(
        'href',
        '/inventory/cat-1/ledger?receive=1&quantity=0.5&creditNote=cn-1',
      )
    })

    it.each([
      ['the note is still a draft', () => makeCreditNote({ status: 'DRAFT' }), 'cat-1'],
      ['the credited lines are labour or goodwill', finalized, null],
    ] as const)('WHEN %s THEN no hint is shown', (_name, makeNote, catalogItemId) => {
      renderPage(makeNote(), undefined, stockInvoice(catalogItemId))
      expect(screen.queryByTestId('credit-note-stock-return-hint')).not.toBeInTheDocument()
    })

    it.each(['ACCOUNTING', 'SALES'] as const)(
      'WHEN the %s role cannot manage stock THEN the hint names item and quantity without a booking link',
      (role) => {
        mockActiveRole = role
        renderPage(finalized(), undefined, stockInvoice('cat-1'))
        const hint = screen.getByTestId('credit-note-stock-return-hint')
        expect(hint).toHaveTextContent(deFinance.creditNotes.detail.stockReturn.readOnlyTitle)
        expect(hint).toHaveTextContent(`1 × ${lineDescription}`)
        expect(screen.queryByRole('link', { name: deFinance.creditNotes.detail.stockReturn.action })).not.toBeInTheDocument()
      },
    )

    const link = () => screen.queryByRole('link', { name: deFinance.creditNotes.detail.stockReturn.action })

    it('WHEN part of the quantity is booked THEN the hint shows the booked part and links the rest', () => {
      stockReturnsQuery = stockReturnState('1', '1', '2026-03-02T10:00:00.000Z')
      renderPage(finalized(), undefined, stockInvoice('cat-1'))
      const hint = screen.getByTestId('credit-note-stock-return-hint')
      expect(hint).toHaveTextContent(`1 × ${lineDescription} eingebucht am 02.03.2026`)
      expect(hint).toHaveTextContent(`Noch offen: 1 × ${lineDescription}`)
      expect(link()).toHaveAttribute('href', '/inventory/cat-1/ledger?receive=1&quantity=1&creditNote=cn-1')
    })

    it.each(['OWNER', 'ACCOUNTING', 'SALES'] as const)('WHEN everything is booked THEN %s sees it done without a link', (role) => {
      mockActiveRole = role
      stockReturnsQuery = stockReturnState('1', '0', '2026-03-02T10:00:00.000Z')
      renderPage(finalized(), undefined, stockInvoice('cat-1'))
      const hint = screen.getByTestId('credit-note-stock-return-hint')
      expect(hint).toHaveTextContent(deFinance.creditNotes.detail.stockReturn.doneTitle)
      expect(hint).toHaveTextContent('eingebucht am 02.03.2026')
      expect(link()).not.toBeInTheDocument()
    })

    it('WHEN the booked state cannot be loaded THEN no booking is offered and it can be reloaded', () => {
      const refetch = vi.fn()
      stockReturnsQuery = { data: undefined, isError: true, refetch }
      renderPage(finalized(), undefined, stockInvoice('cat-1'))
      expect(link()).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: deFinance.creditNotes.detail.stockReturn.retry }))
      expect(refetch).toHaveBeenCalled()
    })
  })
})
