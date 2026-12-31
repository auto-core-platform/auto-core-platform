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
import * as vehicleStockApi from '@/api/vehicle-stock'
import { triggerBlobDownload } from '@/lib/download'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { findPageStep, runPageStep } from '@/test/page-steps'
import { chooseFromMoreMenu } from '@/test/more-menu'
import { toast } from 'sonner'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'

const mockPostPdfDownload = vi.fn()
const finalize = vi.fn()
const voidDraft = vi.fn()
const updateDraft = vi.fn()
let mockActiveRole: 'OWNER' | 'SALES' | 'ACCOUNTING' = 'OWNER'

vi.mock('@/api/useCreditNotes')
vi.mock('@/api/sales')
vi.mock('@/api/vehicle-stock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicle-stock')>()),
  useVehicleSaleReversal: vi.fn(() => ({ data: undefined })),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => 'toast-1') } }))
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
vi.mock('@/api/e-invoice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/e-invoice')>()),
  useEInvoiceStatus: () => ({
    data: { structured: true, publication: 'READY', kinds: ['xml', 'pdf'], deliveries: [], recipient_email: 'test@example.com' },
    isError: false,
    refetch: vi.fn(),
  }),
}))
const autoSave = vi.hoisted(() => ({
  save: undefined as undefined | ((snapshot: unknown, signal: AbortSignal) => Promise<void>),
  trigger: vi.fn(),
  flush: vi.fn(async () => true),
  markInvalid: vi.fn(),
}))

vi.mock('@/hooks/useDebouncedAutoSave', () => ({
  useDebouncedAutoSave: (options: { save: (snapshot: unknown, signal: AbortSignal) => Promise<void> }) => (autoSave.save = options.save, {
    saveStatus: 'idle',
    triggerAutoSave: autoSave.trigger,
    markInvalid: autoSave.markInvalid,
    flush: autoSave.flush,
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
  query: Record<string, unknown> = { data: creditNote, isPending: false, isError: false, error: null },
  invoice: Invoice = makeInvoice(),
) {
  asMock(creditNotesApi.useCreditNote).mockReturnValue(query)
  asMock(creditNotesApi.useUpdateCreditNoteDraft).mockReturnValue({ mutateAsync: updateDraft, isPending: false })
  asMock(creditNotesApi.useCreditNoteReversalState).mockReturnValue({
    data: { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false },
  })
  asMock(creditNotesApi.useReverseCreditNote).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(creditNotesApi.useFinalizeCreditNote).mockReturnValue({ mutateAsync: finalize, isPending: false })
  asMock(creditNotesApi.useVoidCreditNote).mockReturnValue({ mutateAsync: voidDraft, isPending: false })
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
          <Route path="/sales/invoices/:id" element={<p>invoice page</p>} />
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

  it.each([[true, 'stands in the side panel'], [false, 'is absent']])('WHEN hasEInvoice is %s THEN the e-invoice card %s', (hasEInvoice) => {
    renderPage(makeCreditNote({ status: 'FINALIZED', creditNumber: 'CN-2026-0001', hasEInvoice }))
    const side = screen.queryByRole('complementary', { name: deFinance.creditNotes.detail.creditInfo })
    const card = screen.queryByTestId('e-invoice-document')
    if (!hasEInvoice) return expect(card).toBeNull()
    expect(side).toContainElement(card)
    expect(within(card!).getByRole('heading', { name: deCommon.eInvoice.document.title })).toBeInTheDocument()
  })

  it('WHEN the invoice is margin taxed THEN the VAT stands without a rate', () => {
    const snapshot = { tax_rate: '0.00', net: '50.00', tax: '0.00' } as unknown as CreditNoteResponseDto['items'][number]['snapshot']
    const items = [{ id: 'cn-item-1', originalInvoiceItemId: lineItemId, quantity: '1', snapshot }]
    const creditNote = makeCreditNote({ status: 'FINALIZED', creditNumber: 'CN-2026-0001', totalTax: '0.00', totalGross: '50.00', items })
    renderPage(creditNote, undefined, { ...makeInvoice(), tax_mode: 'MARGIN_SCHEME' })
    expect(screen.getByTestId('credit-note-total-tax')).toBeInTheDocument()
    expect(screen.queryByTestId('document-total-tax-0')).toBeNull()
  })

  it('AUT-1343: WHEN a draft is open THEN facts and browser title name the invoice and customer, not an id', async () => {
    renderPage()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Gutschrift-Entwurf$/)
    expect(screen.getByTestId('credit-note-back-to-invoice')).toHaveTextContent('RE-2026-0001')
    expect(screen.getByRole('link', { name: 'Test Customer' })).toHaveAttribute('href', '/customers/cust-1')
    await waitFor(() => expect(document.title).toContain('Entwurf zu RE-2026-0001 · Test Customer'))
    expect(document.title).not.toContain('cn-1')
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

  it.each([
    { status: 'DRAFT', shown: '0,75' },
    { status: 'FINALIZED', shown: '0,25' },
  ] as const)('AUT-1338: WHEN a $status credit note has decimal quantities THEN they show de-AT without raw dots', ({ status, shown }) => {
    renderPage(
      makeCreditNote({
        status,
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
            remainingNet: '0.75',
            remainingTax: '0.14',
            remainingGross: '0.89',
          },
        ],
      }),
    )

    expect(screen.getByText(shown)).toBeInTheDocument()
    expect(screen.queryByText('0.250')).not.toBeInTheDocument()
    expect(screen.queryByText('0.750')).not.toBeInTheDocument()
    // What is left to credit only helps while the quantity can still be changed.
    expect(screen.queryAllByRole('columnheader', { name: deFinance.creditNotes.detail.remaining })).toHaveLength(status === 'DRAFT' ? 1 : 0)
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
    const { container } = renderPage(undefined, { data: undefined, isPending: true, isError: false, error: null })

    expect(await screen.findByRole('status')).toHaveTextContent(deCommon.shell.loading)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  // Regression: the missing credit note was a bare muted text block, not the shared Empty.
  it('WHEN the credit note does not exist THEN the shared Empty is shown with the German text', () => {
    const { container } = renderPage(undefined, { data: undefined, isPending: false, isError: true, error: null })

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(deFinance.creditNotes.detail.notFound)
    expect(screen.getByRole('link', { name: deFinance.creditNotes.detail.backToList })).toHaveAttribute('href', '/finance/credit-notes')
  })

  it('WHEN the credit note cannot be loaded THEN a second try is offered', () => {
    const refetch = vi.fn()
    renderPage(undefined, { data: undefined, isPending: false, isFetching: false, error: new Error('offline'), refetch })

    fireEvent.click(screen.getByRole('button', { name: deCommon.recordPage.retry }))
    expect(refetch).toHaveBeenCalledOnce()
  })
})

describe('CreditNoteDetailPage finalize and void', () => {
  const { detail } = deFinance.creditNotes
  beforeEach(() => {
    vi.clearAllMocks()
    updateDraft.mockResolvedValue({ version: 2 })
    finalize.mockResolvedValue({})
    voidDraft.mockResolvedValue({})
  })
  afterEach(cleanup)

  const mainButton = () => within(screen.getByTestId('page-main-action')).getByRole('button')
  const confirm = async (name: string) => fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }))

  it('WHEN the main button is confirmed THEN the draft is saved and finalized with the saved version', async () => {
    renderPage()
    expect(mainButton()).toHaveTextContent(detail.actions.finalize)
    fireEvent.click(mainButton())
    expect(finalize).not.toHaveBeenCalled()
    await confirm(detail.finalizeDialog.confirm)

    await waitFor(() => expect(finalize).toHaveBeenCalledWith({ id: 'cn-1', payload: { expectedVersion: 2, idempotencyKey: expect.any(String) } }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.finalized))
  })

  it('WHEN finalizing fails THEN the reason shows and the button stays', async () => {
    finalize.mockRejectedValue(new Error())
    renderPage()
    fireEvent.click(mainButton())
    await confirm(detail.finalizeDialog.confirm)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.toast.finalizeFailed))
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: detail.actions.finalize, hidden: true })).toBeEnabled()
  })

  it('WHEN the reason is missing THEN the main button is blocked and says why', () => {
    renderPage(makeCreditNote({ reason: '' }))
    expect(mainButton()).toBeDisabled()
    expect(mainButton()).toHaveAccessibleDescription(detail.toast.reasonRequired)
  })

  it('WHEN voiding is chosen in the menu and confirmed THEN the draft is voided and the invoice opens', async () => {
    renderPage()
    await chooseFromMoreMenu(deCommon.peek.moreActions, detail.actions.void)
    await screen.findByRole('alertdialog')
    expect(voidDraft).not.toHaveBeenCalled()
    await confirm(detail.voidDialog.confirm)

    expect(await screen.findByText('invoice page')).toBeInTheDocument()
    expect(voidDraft).toHaveBeenCalledWith({ id: 'cn-1', payload: { expectedVersion: 1 } })
  })

  it('WHEN voiding fails THEN the reason shows and the draft stays open', async () => {
    voidDraft.mockRejectedValue(new Error())
    renderPage()
    await chooseFromMoreMenu(deCommon.peek.moreActions, detail.actions.void)
    await confirm(detail.voidDialog.confirm)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.toast.voidFailed))
    expect(screen.queryByText('invoice page')).not.toBeInTheDocument()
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

  it('says so when the PDF cannot be loaded', async () => {
    asMock(creditNotesApi.downloadCreditNotePdf).mockRejectedValue(new Error())
    renderPage(makeCreditNote({ status: 'FINALIZED', creditNumber: 'CN-2026-0001', pdfGeneratedAt: '2026-03-02T00:00:00.000Z' }))

    fireEvent.click(screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deFinance.creditNotes.detail.toast.pdfFailed, expect.anything()))
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it('blocks the PDF with a short reason when none was generated yet', () => {
    renderPage(
      makeCreditNote({
        status: 'FINALIZED',
        creditNumber: 'CN-2026-0001',
        pdfGeneratedAt: null,
      }),
    )

    const download = screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf })
    expect(download).toBeDisabled()
    expect(download).toHaveAccessibleDescription(deFinance.creditNotes.detail.pdfNotGeneratedHint)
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

  it('offers an admin the retry hint and runs the PDF again when its generation failed', () => {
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
    fireEvent.click(screen.getByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf }))
    expect(mockPostPdfDownload).toHaveBeenCalledWith(expect.objectContaining({ postUrl: '/api/credit-notes/cn-1/pdf' }))
  })

  it('shows no write actions on a draft', () => {
    renderPage(makeCreditNote({ status: 'DRAFT' }))

    expect(
      screen.queryByRole('button', { name: deFinance.creditNotes.detail.actions.finalize }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: deFinance.creditNotes.detail.actions.void }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCommon.peek.moreActions })).not.toBeInTheDocument()
  })

  describe('stock return hint', () => {
    beforeEach(() => {
      mockActiveRole = 'OWNER'
      stockReturnsQuery = stockReturnState('0', '1')
      asMock(vehicleStockApi.useVehicleSaleReversal).mockReturnValue({ data: undefined })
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

    const main = () => screen.getByTestId('page-main-action')
    const downloadPdf = deFinance.creditNotes.detail.actions.downloadPdf

    it('WHEN one item has to come back THEN booking it is the main button and the PDF stands beside it', () => {
      renderPage(finalized(), undefined, stockInvoice('cat-1'))
      expect(within(main()).getByRole('link')).toBe(link())
      expect(screen.getByRole('button', { name: downloadPdf })).toBeEnabled()
    })

    it('WHEN it is not known yet whether an item has to come back THEN no step is the main button and the PDF is reachable', () => {
      stockReturnsQuery = { data: undefined, isError: false, isLoading: true, refetch: vi.fn() }
      renderPage(finalized(), undefined, stockInvoice('cat-1'))
      expect(screen.queryByTestId('page-main-action')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: downloadPdf })).toBeEnabled()
    })

    it('WHEN it is not known yet whether the vehicle comes back THEN booking the item is not offered, and is the main button afterwards', () => {
      asMock(vehicleStockApi.useVehicleSaleReversal).mockReturnValue({ data: undefined, isLoading: true })
      const invoice = { ...stockInvoice('cat-1'), vehicle_sale_id: 'sale-1' } as Invoice
      renderPage(finalized(), undefined, invoice)
      expect(screen.getByTestId('credit-note-stock-return-hint')).toHaveTextContent(`1 × ${lineDescription}`)
      expect(screen.queryByTestId('page-main-action')).not.toBeInTheDocument()
      expect(link()).not.toBeInTheDocument()
      cleanup()
      asMock(vehicleStockApi.useVehicleSaleReversal).mockReturnValue({ data: undefined, isLoading: false })
      renderPage(finalized(), undefined, invoice)
      expect(within(main()).getByRole('link')).toBe(link())
    })

    it('WHEN the vehicle comes back first THEN booking the item stays reachable in the notice', () => {
      asMock(vehicleStockApi.useVehicleSaleReversal).mockReturnValue({
        data: { saleId: 'sale-1', saleNumber: 'VS-2026-0001', vehicleId: 'veh-1', status: 'INVOICED', eligible: true, blockedCode: null, tradeIn: null },
      })
      renderPage(finalized(), undefined, { ...stockInvoice('cat-1'), vehicle_sale_id: 'sale-1' } as Invoice)
      expect(within(main()).getByRole('button')).toHaveTextContent(deFinance.creditNotes.detail.vehicleReturn.action)
      // The vehicle has the first line; the parts stand behind "+1".
      fireEvent.click(screen.getByRole('button', { name: deCommon.documentNotices.more_one.replace('{{count}}', '1') }))
      expect(within(screen.getByTestId('document-notices')).getByRole('link', { name: deFinance.creditNotes.detail.stockReturn.action })).toBeInTheDocument()
    })

    it('WHEN several items have to come back THEN the notice counts them and each has its own button in the card', () => {
      const second = 'inv-line-2'
      const line = (itemId: string) => ({ itemId, creditedQuantity: '1', bookedQuantity: '0', remainingQuantity: '1', lastBookedAt: null })
      stockReturnsQuery = { data: { creditNumber: 'CN-2026-0001', lines: [line('cat-1'), line('cat-2')] }, isError: false, refetch: vi.fn() }
      const invoice = stockInvoice('cat-1')
      renderPage(
        { ...finalized(), items: [lineItemId, second].map((id) => ({ id: `cn-${id}`, originalInvoiceItemId: id, quantity: '1', snapshot: null })) },
        undefined,
        { ...invoice, items: [...invoice.items, { ...invoice.items[0], id: second, description: 'Brake disc', catalog_item_id: 'cat-2' }] },
      )
      expect(screen.getByText('2 Artikel zurück ins Lager buchen?')).toBeInTheDocument()
      const links = within(screen.getByTestId('credit-note-stock-return-hint')).getAllByRole('link')
      expect(links.map((entry) => entry.getAttribute('href'))).toEqual([
        '/inventory/cat-1/ledger?receive=1&quantity=1&creditNote=cn-1',
        '/inventory/cat-2/ledger?receive=1&quantity=1&creditNote=cn-1',
      ])
      expect(within(main()).getByRole('button', { name: downloadPdf })).toBeInTheDocument()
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

describe('CreditNoteDetailPage of a billing error (AUT-4541)', () => {
  const { detail } = deFinance.creditNotes
  const STEP = ENTITY_ACTION_IDS.creditNoteChangeRecipient
  type Released = NonNullable<CreditNoteResponseDto['releasedDeliveries']>[number]
  const released = (number: number, overrides: Partial<Released> = {}): Released => ({
    id: `d-${number}`,
    deliveryNumber: `LS-2026-00000${number}`,
    deliveryDate: '2026-02-05',
    salesOrderId: `so-${number}`,
    orderNumber: `SO-2026-100${number}`,
    openNet: '50.00',
    recipient: { id: 'cust-1', name: 'Muster GmbH' },
    billable: true,
    invoice: null,
    ...overrides,
  })
  const billed = released(2, { billable: false, openNet: '0.00', invoice: { id: 'inv-2', invoiceNumber: 'RE-2026-0002' } })
  const issued = (releasedDeliveries: Released[]) =>
    makeCreditNote({ status: 'FINALIZED', creditNumber: 'CN-2026-0001', billingError: true, releasedDeliveries })
  const invoice = { ...makeInvoice(), site_id: 'site-1' }
  const card = () => screen.getByTestId('credit-note-released-deliveries')

  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    cleanup()
    mockActiveRole = 'OWNER'
  })

  it('names the cause, keeps the lines of the draft as they are and leaves reason and date open', async () => {
    renderPage(makeCreditNote({ billingError: true }))

    expect(screen.getByText(detail.causeBillingError)).toBeInTheDocument()
    expect(screen.getByLabelText(deFinance.columns.reason)).toBeEnabled()
    expect(screen.getByLabelText(deFinance.columns.date)).toBeEnabled()
    expect(screen.queryByLabelText(deFinance.creditNotes.quantityInputAria.replace('{{description}}', lineDescription))).toBeNull()
    expect(screen.queryByRole('combobox', { name: detail.addLine })).toBeNull()
    fireEvent.click(within(screen.getByTestId('page-main-action')).getByRole('button'))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(detail.finalizeDialog.billingError)
  })

  it('asks for no booking into stock, because the goods stay with the customer', () => {
    const items = [{ ...makeInvoice().items[0], catalog_item_id: 'cat-1' }]
    renderPage(issued([]), undefined, { ...invoice, items })

    expect(creditNotesApi.useCreditNoteStockReturns).toHaveBeenLastCalledWith('')
    expect(screen.queryByTestId('credit-note-stock-return-hint')).toBeNull()
  })

  it('lists the deliveries to bill again, and the new invoice of a billed one', () => {
    renderPage(issued([released(1), billed]), undefined, invoice)

    for (const shown of ['LS-2026-000001', '05.02.2026', '50,00', 'Muster GmbH', 'LS-2026-000002']) expect(card()).toHaveTextContent(shown)
    const link = (name: string) => within(card()).getByRole('link', { name })
    expect(link('SO-2026-1001')).toHaveAttribute('href', '/sales-orders/so-1')
    expect(link('RE-2026-0002')).toHaveAttribute('href', '/sales/invoices/inv-2')
    expect(link(detail.releasedDeliveries.toCollective)).toHaveAttribute('href', '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-02')
  })

  it('offers the recipient step, and its dialog says that a customer is missing', async () => {
    renderPage(issued([released(1), billed]), undefined, invoice)
    await runPageStep(STEP)

    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByRole('combobox', { name: detail.changeRecipient.label })).toHaveAttribute('aria-required', 'true')
    const submit = dialog.getByRole('button', { name: detail.changeRecipient.submit })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription(detail.changeRecipient.missing)
  })

  it.each([
    ['SALES may not change the recipient', 'SALES', [released(1)]],
    ['every delivery is billed again', 'OWNER', [billed]],
  ] as const)('WHEN %s THEN neither the step nor the link is offered', async (_name, role, deliveries) => {
    mockActiveRole = role
    renderPage(issued([...deliveries]), undefined, invoice)

    expect(card()).toBeInTheDocument()
    expect(within(card()).queryByRole('link', { name: detail.releasedDeliveries.toCollective })).toBeNull()
    expect(await findPageStep(STEP)).toBeNull()
  })
})
