import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import InvoiceDraftEditPage from './InvoiceDraftEditPage'
import { deSales } from '@/test/de-sales'
import deCommon from '../../../../../locales/de/common.json'
import deErrors from '../../../../../locales/de/errors.json'

const invoiceEditor = deSales.invoiceEditor
const accountingMappingIncomplete = deErrors.codes.ACCOUNTING_MAPPING_INCOMPLETE
import { invoiceKeys } from '@/api/sales'
import * as salesApi from '@/api/sales'
import * as salesOrdersApi from '@/api/sales-orders'
import * as inventoryApi from '@/api/inventory'
import type { Customer } from '@/api/types'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
import { triggerBlobDownload } from '@/lib/download'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { formatCurrency } from '@/lib/format'
import { saveInvoiceDraftInOrder } from '@/api/invoice-draft-version'
import { addDays, format } from 'date-fns'

const mockNavigate = vi.fn()

const accessRef = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRef.role) }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

vi.mock('@/api/sales')
vi.mock('@/api/sales-orders')
vi.mock('@/api/inventory')
vi.mock('@/lib/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download')>()),
  triggerBlobDownload: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}))

import { toast } from 'sonner'

vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({
    onChange,
  }: {
    onChange: (customer: Customer | null) => void
  }) => (
    <button
      type="button"
      onClick={() =>
        onChange({
          id: 'cust-1',
          type: 'PRIVATE',
          first_name: 'Ada',
          last_name: 'Lovelace',
          email: 'ada@example.com',
        })
      }
    >
      Select customer
    </button>
  ),
}))

vi.mock('./InvoicePreviewDialog', () => ({
  InvoicePreviewDialog: ({ invoiceId, open }: { invoiceId: string; open: boolean }) =>
    open ? <div role="dialog" data-testid="draft-preview">{invoiceId}</div> : null,
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const mockInvoice = {
  id: 'inv-1',
  status: 'DRAFT',
  sales_order_id: 'so-1',
  customer_id: 'cust-1',
  customer: {
    id: 'cust-1',
    type: 'PRIVATE',
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
  },
  // Today, so the default supply date never counts as unusual (AUT-3328).
  date: new Date().toISOString(),
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '1',
  total_tax: '0.2',
  total_gross: '1.2',
  items: [
    {
      id: 'line-1',
      workshop_task_line_item_id: 'wtl-965-workshop',
      description: 'Brake pads',
      quantity: '1',
      unit_price: '1',
      tax_rate: '20',
      line_total: '1',
    },
  ],
}

describe('InvoiceDraftEditPage autosave', () => {
  let queryClient: QueryClient
  const invoiceRef = { current: mockInvoice as typeof mockInvoice }

  beforeEach(() => {
    invoiceRef.current = { ...mockInvoice, items: [{ ...mockInvoice.items[0] }] }
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.clearAllMocks()
    accessRef.role = 'ADMIN'
    mockNavigate.mockReset()
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: { id: 'so-1', status: 'CONFIRMED' },
      isLoading: false,
    })
    asMock(salesApi.useInvoice).mockImplementation(() => ({
      data: invoiceRef.current,
      isLoading: false,
      error: null,
    }))
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
  })

  const renderPage = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/sales/invoices/inv-1/edit']}>
          <Routes>
            <Route path="/sales/invoices/:id/edit" element={<InvoiceDraftEditPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

  const openFinalizeDialog = () => {
    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.draft.finalize }))
  }

  const confirmFinalize = () => {
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: invoiceEditor.finalizeDialog.confirm }),
    )
  }

  it('WHEN ACCOUNTING (invoice.read only) opens the draft THEN it is read-only with a notice, no issue action and no save request (AUT-2380)', async () => {
    accessRef.role = 'ACCOUNTING'
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })

    renderPage()

    expect(screen.getByTestId('invoice-draft-read-only')).toHaveTextContent(deSales.invoices.draft.readOnlyNotice)
    expect(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)).toBeDisabled()
    expect(screen.queryByRole('button', { name: deSales.invoices.draft.finalize })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: invoiceEditor.lineItemsTable.addLine })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Position 1 entfernen/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Position 1/ })).not.toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 200))
    expect(updateMutation).not.toHaveBeenCalled()
  })

  it('WHEN ADMIN opens the draft THEN there is no read-only notice and the issue action stays (AUT-2380)', () => {
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    renderPage()
    expect(screen.queryByTestId('invoice-draft-read-only')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSales.invoices.draft.finalize })).toBeInTheDocument()
  })

  it('WHEN a note save stored a failed autosave change THEN leaving neither sends it again nor reports it (AUT-3322)', async () => {
    const updateMutation = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    const { unmount } = renderPage()
    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value: 'Brake pads premium' },
    })
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1), { timeout: DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 4 })

    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.draft.internalNotesEmpty }))
    const field = screen.getByRole('textbox', { name: deSales.invoices.draft.internalNotesAria })
    fireEvent.change(field, { target: { value: 'B' } })
    fireEvent.blur(field)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deSales.invoices.draft.internalNotesSaved))
    unmount()

    expect(updateMutation).toHaveBeenCalledTimes(2)
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  const clickPreview = () =>
    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.detail.preview }))
  const changeDescription = (value: string) =>
    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value },
    })

  it('WHEN a line was just changed and "Vorschau" is clicked THEN it opens only after that change is saved (AUT-3336)', async () => {
    let finishSave = () => {}
    const updateMutation = vi.fn(
      () => new Promise((resolve) => { finishSave = () => resolve(mockInvoice) }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    changeDescription('Brake pads premium')

    clickPreview()

    // Sent at once, not after the autosave delay, and the preview waits for the answer.
    expect(updateMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          items: [expect.objectContaining({ description: 'Brake pads premium' })],
        }),
      }),
    )
    expect(screen.queryByTestId('draft-preview')).not.toBeInTheDocument()
    finishSave()
    expect(await screen.findByTestId('draft-preview')).toHaveTextContent('inv-1')
  })

  it('WHEN the save before "Vorschau" fails THEN no preview opens and the user is told (AUT-3336)', async () => {
    const updateMutation = vi.fn().mockRejectedValue(new Error('offline'))
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    changeDescription('Brake pads premium')

    clickPreview()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSales.invoices.draft.previewUnsaved))
    expect(screen.queryByTestId('draft-preview')).not.toBeInTheDocument()
  })

  it('WHEN a line is incomplete THEN "Vorschau" sends nothing and does not open (AUT-3336)', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    changeDescription('')

    clickPreview()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSales.invoices.draft.previewUnsaved))
    expect(updateMutation).not.toHaveBeenCalled()
    expect(screen.queryByTestId('draft-preview')).not.toBeInTheDocument()
  })

  it('WHEN a read-only role clicks "Vorschau" THEN it opens without a save request (AUT-3336)', async () => {
    accessRef.role = 'ACCOUNTING'
    const updateMutation = vi.fn()
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()

    clickPreview()

    expect(await screen.findByTestId('draft-preview')).toBeInTheDocument()
    expect(updateMutation).not.toHaveBeenCalled()
  })

  it('WHEN a discounted line was removed and "Vorschau" is clicked THEN undo can no longer restore it without its discount (AUT-3336)', async () => {
    const discounted = {
      ...mockInvoice.items[0],
      id: 'line-2',
      description: 'Discounted part',
      line_discount_type: 'PERCENTAGE',
      line_discount_value: '10',
    }
    invoiceRef.current = { ...mockInvoice, items: [mockInvoice.items[0], discounted] }
    let finishSave = () => {}
    const updateMutation = vi.fn(
      (_variables: { payload: { items: unknown[] } }) =>
        new Promise((resolve) => { finishSave = () => resolve(mockInvoice) }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    fireEvent.click(
      screen.getByRole('button', {
        name: invoiceEditor.lineItemsTable.removeLineAria.replace('{{index}}', '2'),
      }),
    )
    expect(updateMutation).not.toHaveBeenCalled()
    const undoToast = vi.mocked(toast.success).mock.calls[0]![1] as unknown as { action: { onClick: () => void } }

    clickPreview()
    act(() => undoToast.action.onClick())

    expect(toast.dismiss).toHaveBeenCalled()
    expect(screen.queryByDisplayValue('Discounted part')).not.toBeInTheDocument()
    // A save slower than the autosave delay: resuming autosave must neither repeat nor abort it.
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 200))
    finishSave()
    expect(await screen.findByTestId('draft-preview')).toBeInTheDocument()
    expect(updateMutation).toHaveBeenCalledTimes(1)
    expect(updateMutation.mock.calls[0]![0].payload.items).toHaveLength(1)
  })

  const priceField = () => document.querySelectorAll<HTMLInputElement>('input[id$="-price"]')[0]!
  const lineCount = () => screen.getAllByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder).length

  it.each([
    {
      edit: 'a price is changed and changed back',
      reverse: () => {
        fireEvent.change(priceField(), { target: { value: '1000' } })
        fireEvent.change(priceField(), { target: { value: '100' } })
      },
    },
    {
      edit: 'a line is removed and restored',
      reverse: () => {
        fireEvent.click(
          screen.getByRole('button', { name: invoiceEditor.lineItemsTable.removeLineAria.replace('{{index}}', '2') }),
        )
        const undoToast = vi.mocked(toast.success).mock.calls[0]![1] as unknown as { action: { onClick: () => void } }
        act(() => undoToast.action.onClick())
      },
    },
  ])('WHEN $edit while the save for "Vorschau" runs THEN the draft stored last is the one in the editor (AUT-3336)', async ({ reverse }) => {
    invoiceRef.current = { ...mockInvoice, items: [mockInvoice.items[0], { ...mockInvoice.items[0], id: 'line-2' }] }
    const finishSaves: Array<() => void> = []
    const updateMutation = vi.fn(
      (_variables: { payload: { items: Array<{ unitPrice: number }> } }) =>
        new Promise((resolve) => { finishSaves.push(() => resolve(mockInvoice)) }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    const { unmount } = renderPage()
    fireEvent.change(priceField(), { target: { value: '100' } })

    clickPreview()
    expect(updateMutation).toHaveBeenCalledTimes(1)
    reverse()
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 200))
    expect(lineCount()).toBe(2)
    // Leaving sends whatever is still waiting.
    unmount()
    await act(async () => finishSaves.forEach((finish) => finish()))

    const stored = updateMutation.mock.calls.at(-1)![0].payload.items
    expect(stored.map((item) => item.unitPrice)).toEqual([100, 1])
  })

  const sentPrices = (mutation: ReturnType<typeof vi.fn>) =>
    mutation.mock.calls.map(
      ([variables]) => (variables as { payload: { items: Array<{ unitPrice: number }> } }).payload.items[0]!.unitPrice,
    )

  it('WHEN a price is taken back while its autosave still runs and "Vorschau" is clicked THEN the old price is sent again before it opens (AUT-3336)', async () => {
    const finishSaves: Array<() => void> = []
    const updateMutation = vi.fn(() => new Promise((resolve) => { finishSaves.push(() => resolve(mockInvoice)) }))
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    fireEvent.change(priceField(), { target: { value: '1000' } })
    await waitFor(() => expect(updateMutation).toHaveBeenCalledTimes(1), { timeout: DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 4 })
    fireEvent.change(priceField(), { target: { value: '1' } })

    clickPreview()

    expect(sentPrices(updateMutation)).toEqual([1000, 1])
    await act(async () => finishSaves.forEach((finish) => finish()))
    expect(await screen.findByTestId('draft-preview')).toBeInTheDocument()
    expect(sentPrices(updateMutation).at(-1)).toBe(1)
  })

  it('WHEN a note save stored a price that was then taken back THEN "Vorschau" sends the editor price again (AUT-3336)', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    fireEvent.change(priceField(), { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.draft.internalNotesEmpty }))
    const note = screen.getByRole('textbox', { name: deSales.invoices.draft.internalNotesAria })
    fireEvent.change(note, { target: { value: 'B' } })
    fireEvent.blur(note)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deSales.invoices.draft.internalNotesSaved))
    fireEvent.change(priceField(), { target: { value: '1' } })

    clickPreview()

    expect(await screen.findByTestId('draft-preview')).toBeInTheDocument()
    expect(sentPrices(updateMutation).at(-1)).toBe(1)
  })

  it('WHEN the draft has a version conflict THEN "Vorschau" does not open and the user is told (AUT-3336)', async () => {
    const stale = { response: { status: 409, data: { code: 'INVOICE_DRAFT_VERSION_STALE' } } }
    const updateMutation = vi.fn(({ id }: { id: string }) =>
      saveInvoiceDraftInOrder(id, undefined, () => Promise.reject(stale)),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    changeDescription('Brake pads premium')
    expect(await screen.findByTestId('invoice-draft-conflict', {}, { timeout: 2000 })).toBeInTheDocument()

    clickPreview()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSales.invoices.draft.previewUnsaved))
    expect(screen.queryByTestId('draft-preview')).not.toBeInTheDocument()
    expect(updateMutation).toHaveBeenCalledTimes(1)
  })

  it('auto-saves draft updates for a sales-order-sourced invoice', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })

    renderPage()

    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value: 'Brake pads premium' },
    })

    await waitFor(
      () => {
        expect(updateMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'inv-1',
            payload: expect.objectContaining({
              items: expect.arrayContaining([
                expect.objectContaining({ description: 'Brake pads premium' }),
              ]),
            }),
          }),
        )
      },
      { timeout: 2000 },
    )

    expect(await screen.findByText(deCommon.documentSave.saved)).toBeInTheDocument()
  })

  it('includes workshopTaskLineItemId from the loaded invoice in autosave PATCH items', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })

    renderPage()

    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value: 'Brake pads premium' },
    })

    await waitFor(
      () => {
        expect(updateMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: expect.objectContaining({
              items: expect.arrayContaining([
                expect.objectContaining({
                  description: 'Brake pads premium',
                  workshopTaskLineItemId: 'wtl-965-workshop',
                }),
              ]),
            }),
          }),
        )
      },
      { timeout: 2000 },
    )
  })

  it('does not PATCH an unchanged draft on open', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })

    renderPage()
    await screen.findByDisplayValue('Brake pads')

    await new Promise((resolve) => {
      setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
    })

    expect(updateMutation).not.toHaveBeenCalled()
  })

  it('does not re-hydrate from a refetched invoice object while the user is editing', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })

    const { rerender } = renderPage()
    await screen.findByDisplayValue('Brake pads')

    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value: 'User typed value' },
    })

    const callsAfterEdit = updateMutation.mock.calls.length

    invoiceRef.current = {
      ...mockInvoice,
      items: [{ ...mockInvoice.items[0], description: 'Brake pads' }],
    }
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/sales/invoices/inv-1/edit']}>
          <Routes>
            <Route path="/sales/invoices/:id/edit" element={<InvoiceDraftEditPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByDisplayValue('User typed value')).toBeInTheDocument()
    expect(updateMutation.mock.calls.length).toBe(callsAfterEdit)
  })

  it('seeds invoice detail cache with FINALIZED before navigating to detail', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    const finalized = {
      ...mockInvoice,
      status: 'FINALIZED',
      invoice_number: 'RE-2026-0001',
    }
    const finalizeMutation = vi.fn().mockResolvedValue(finalized)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: finalizeMutation,
      isPending: false,
    })

    renderPage()

    openFinalizeDialog()
    confirmFinalize()

    await waitFor(() => {
      expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toEqual(finalized)
      expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-1')
    })
  })

  it('does not block finalize when the linked sales order is still draft', async () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: { id: 'so-1', status: 'DRAFT' },
      isLoading: false,
    })
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(mockInvoice),
      isPending: false,
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })

    renderPage()

    const finalizeButton = await screen.findByRole('button', { name: deSales.invoices.draft.finalize })
    expect(finalizeButton).not.toBeDisabled()
    fireEvent.click(finalizeButton)
    expect(await screen.findByText(invoiceEditor.finalizeDialog.title)).toBeInTheDocument()
  })

  it('calls finalize after confirm and navigates only on success', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    const finalizeMutation = vi.fn().mockResolvedValue({
      ...mockInvoice,
      status: 'FINALIZED',
      invoice_number: 'RE-2026-0001',
    })
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: finalizeMutation,
      isPending: false,
    })

    renderPage()

    openFinalizeDialog()
    confirmFinalize()

    await waitFor(() => {
      expect(updateMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'inv-1',
        }),
      )
      expect(finalizeMutation).toHaveBeenCalledWith('inv-1')
      expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-1')
      expect(toast.success).toHaveBeenCalledWith(deSales.invoices.draft.finalizedSuccess)
    })
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it('labels the finalize action Finalize and offers no Print action', async () => {
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(mockInvoice),
      isPending: false,
    })

    renderPage()

    expect(await screen.findByRole('button', { name: deSales.invoices.draft.finalize })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument()

    openFinalizeDialog()

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('button', { name: invoiceEditor.finalizeDialog.confirm })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument()
  })

  it('surfaces the branding writer gate message when finalize is blocked', async () => {
    const brandingGateMessage =
      'Rechnungen mit Briefpapier sind in dieser Umgebung noch nicht aktiviert. Das Ausstellen ist möglich, sobald die Funktion freigeschaltet ist.'
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    const finalizeMutation = vi.fn().mockRejectedValue(
      Object.assign(new Error('api'), {
        status: 503,
        data: { statusCode: 503, code: 'INVOICE_BRANDING_WRITER_DISABLED' },
      }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: finalizeMutation,
      isPending: false,
    })

    renderPage()

    openFinalizeDialog()
    confirmFinalize()

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(brandingGateMessage)
      expect(screen.getByText(brandingGateMessage)).toBeInTheDocument()
      expect(mockNavigate).not.toHaveBeenCalled()
    })
  })

  it('surfaces Nest API errors when finalize fails and does not navigate', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    const finalizeMutation = vi.fn().mockRejectedValue(
      Object.assign(new Error('api'), {
        status: 422,
        data: { statusCode: 422, code: 'ACCOUNTING_MAPPING_INCOMPLETE' },
      }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: finalizeMutation,
      isPending: false,
    })

    renderPage()

    openFinalizeDialog()
    confirmFinalize()

    await waitFor(() => {
      expect(finalizeMutation).toHaveBeenCalledWith('inv-1')
      expect(toast.error).toHaveBeenCalledWith(accountingMappingIncomplete)
      expect(screen.getByText(accountingMappingIncomplete)).toBeInTheDocument()
      expect(mockNavigate).not.toHaveBeenCalled()
    })
  })

  it('shows ATP 409 finalize errors inside the confirm dialog', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    const finalizeMutation = vi.fn().mockRejectedValue(
      Object.assign(new Error('api'), {
        status: 409,
        data: { statusCode: 409, code: 'HTTP_409' },
      }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: finalizeMutation,
      isPending: false,
    })

    renderPage()

    openFinalizeDialog()
    confirmFinalize()

    const conflictMessage = 'Die Anfrage steht im Konflikt mit dem aktuellen Stand.'

    await waitFor(() => {
      expect(screen.getByText(conflictMessage)).toBeInTheDocument()
      expect(toast.error).toHaveBeenCalledWith(conflictMessage)
    })

    expect(screen.getByText(invoiceEditor.finalizeDialog.title)).toBeInTheDocument()
  })

  it('surfaces API message when autosave fails', async () => {
    const updateMutation = vi.fn().mockRejectedValue(
      Object.assign(new Error('api'), {
        status: 400,
        data: { statusCode: 400, code: 'SOURCE_DOCUMENT_REQUIRED' },
      }),
    )
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: updateMutation,
      isPending: false,
    })

    renderPage()

    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value: 'Updated line' },
    })

    await waitFor(
      () => {
        expect(toast.error).toHaveBeenCalledWith(deCommon.documentSave.error, {
          description:
            'Rechnungen ohne zugrunde liegenden Auftrag sind nicht möglich. Bitte legen Sie die Rechnung aus einem Kundenauftrag an.',
        })
      },
      { timeout: 3000 },
    )
  })

  describe('characterization', () => {
    const invoiceWith = (overrides: Record<string, unknown>) =>
      ({ ...mockInvoice, ...overrides }) as typeof mockInvoice
    const neverSettles = () => new Promise<never>(() => {})
    const descriptionInput = () =>
      screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)
    const waitForDebounce = () =>
      new Promise((resolve) => {
        setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
      })
    const mockUpdate = (mutateAsync: ReturnType<typeof vi.fn>) =>
      asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync, isPending: false })
    const mockFinalize = (mutateAsync: ReturnType<typeof vi.fn>) =>
      asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync, isPending: false })
    // Text matchers do not normalize the no-break space that de-AT currency output uses.
    const money = (amount: number) => formatCurrency(amount).replace(/\s/g, ' ')

    it('shows the not-found notice when the route has no invoice id', () => {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/sales/invoices/edit']}>
            <Routes>
              <Route path="/sales/invoices/edit" element={<InvoiceDraftEditPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      expect(screen.getByText(deSales.invoices.draft.notFound)).toBeInTheDocument()
    })

    it('shows a skeleton with the loading label while the invoice is loading', async () => {
      asMock(salesApi.useInvoice).mockImplementation(() => ({
        data: undefined,
        isLoading: true,
        error: null,
      }))

      renderPage()

      expect(await screen.findByRole('status')).toHaveTextContent(deSales.invoices.draft.loading)
    })

    it('shows the load failure when the invoice query errors', () => {
      asMock(salesApi.useInvoice).mockImplementation(() => ({
        data: undefined,
        isLoading: false,
        error: new Error('boom'),
      }))

      renderPage()

      expect(screen.getByText(deSales.errors.loadFailed)).toBeInTheDocument()
    })

    it('shows the load failure when no invoice comes back', () => {
      asMock(salesApi.useInvoice).mockImplementation(() => ({
        data: undefined,
        isLoading: false,
        error: null,
      }))

      renderPage()

      expect(screen.getByText(deSales.errors.loadFailed)).toBeInTheDocument()
    })

    it('shows the unsupported notice with a link to the invoice when no sales order is linked', () => {
      invoiceRef.current = invoiceWith({ sales_order_id: null })

      renderPage()

      expect(screen.getByRole('heading', { name: deSales.invoices.draft.unsupportedTitle })).toBeInTheDocument()
      expect(screen.getByText(deSales.invoices.draft.unsupportedDescription)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: deSales.invoices.draft.viewInvoice })).toHaveAttribute(
        'href',
        '/sales/invoices/inv-1',
      )
      expect(screen.queryByRole('button', { name: deSales.invoices.draft.finalize })).not.toBeInTheDocument()
    })

    it('shows the not-editable notice when the invoice is no longer a draft', () => {
      invoiceRef.current = invoiceWith({ status: 'FINALIZED' })

      renderPage()

      expect(screen.getByRole('heading', { name: deSales.invoices.draft.notEditableTitle })).toBeInTheDocument()
      expect(screen.getByText(deSales.invoices.draft.notEditableDescription)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: deSales.invoices.draft.viewInvoice })).toHaveAttribute(
        'href',
        '/sales/invoices/inv-1',
      )
    })

    it('links the header back button to the sales order and titles the page', async () => {
      renderPage()

      expect(await screen.findByRole('link', { name: deSales.invoices.draft.backToOrderAria })).toHaveAttribute(
        'href',
        '/sales-orders/so-1',
      )
      expect(screen.getByRole('heading', { name: new RegExp(deSales.invoices.draft.title.replace('{{number}}', '.+')) })).toBeInTheDocument()
    })

    it('disables finalize while the draft has no customer', async () => {
      invoiceRef.current = invoiceWith({ customer: null })

      renderPage()

      expect(await screen.findByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
      expect(screen.queryByText(deSales.invoices.draft.noStreet)).not.toBeInTheDocument()
    })

    it('disables finalize with a spinner while the finalize request is pending', async () => {
      asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: true })

      renderPage()

      const finalizeButton = await screen.findByRole('button', { name: deSales.invoices.draft.finalize })
      expect(finalizeButton).toBeDisabled()
      expect(finalizeButton.querySelector('.animate-spin')).not.toBeNull()
    })

    it('blocks finalize and explains why when the sales order is already invoiced', async () => {
      asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
        data: { id: 'so-1', status: 'INVOICED' },
        isLoading: false,
      })

      renderPage()

      const finalizeButton = await screen.findByRole('button', { name: deSales.invoices.draft.finalize })
      expect(finalizeButton).toBeDisabled()
      expect(finalizeButton).toHaveAttribute('title', deSales.finalize.salesOrderBlocked)
      expect(screen.getByText(deSales.finalize.salesOrderBlocked)).toBeInTheDocument()
    })

    it('blocks finalize without a message while the sales order is still loading', async () => {
      asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: undefined, isLoading: true })

      renderPage()

      expect(await screen.findByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
      expect(screen.queryByText(deSales.finalize.salesOrderBlocked)).not.toBeInTheDocument()
    })

    it('shows the customer address and email under the bill-to field', async () => {
      invoiceRef.current = invoiceWith({
        customer: {
          ...mockInvoice.customer,
          address_street: 'Hauptstraße 1',
          address_zip: '4020',
          address_city: 'Linz',
          address_country: 'Österreich',
        },
      })

      renderPage()

      expect(await screen.findByText('Hauptstraße 1')).toBeInTheDocument()
      expect(screen.getByText('4020 Linz')).toBeInTheDocument()
      expect(screen.getByText('Österreich')).toBeInTheDocument()
      expect(screen.getByText('E-Mail: ada@example.com')).toBeInTheDocument()
    })

    it('falls back to a placeholder when the customer has no street', async () => {
      invoiceRef.current = invoiceWith({ customer: { ...mockInvoice.customer, address_street: null } })

      renderPage()

      expect(await screen.findByText(deSales.invoices.draft.noStreet)).toBeInTheDocument()
    })

    it('shows subtotal, VAT and total for the hydrated lines', async () => {
      invoiceRef.current = invoiceWith({
        items: [{ ...mockInvoice.items[0], quantity: '2', unit_price: '10', tax_rate: '20' }],
      })

      renderPage()

      expect(await screen.findAllByText(money(20))).toHaveLength(2)
      expect(screen.getByText(money(4))).toBeInTheDocument()
      // Line total is net (same as the detail page) in de-AT format: once as the line, once as the subtotal.
      expect(screen.getAllByText(money(20))).toHaveLength(2)
      expect(screen.queryByText('€20.00')).not.toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: deSales.invoiceEditor.lineItemsTable.total })).toBeInTheDocument()
    })

    it('formats a negative line total in de-AT instead of "€-26201.00"', async () => {
      invoiceRef.current = invoiceWith({
        items: [{ ...mockInvoice.items[0], quantity: '-2', unit_price: '10', tax_rate: '20' }],
      })

      renderPage()

      expect((await screen.findAllByText(money(-20))).length).toBeGreaterThan(0)
      expect(screen.queryByText('€-20.00')).not.toBeInTheDocument()
    })

    it('shows no invoice date field and an empty due date while the term is automatic', async () => {
      renderPage()

      expect(await screen.findByTestId('invoice-draft-date')).toHaveTextContent(deSales.invoices.draft.setOnIssue)
      expect(screen.queryByLabelText(deSales.invoices.draft.invoiceDate)).not.toBeInTheDocument()
      expect(screen.getByLabelText(deSales.invoices.draft.dueDate)).toHaveValue('')
    })

    it('shows a stored hand-set due date and does not save it again on open', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      const manualDay = addDays(new Date(), 30)
      asMock(salesApi.useInvoice).mockReturnValue({
        data: invoiceWith({ due_date: `${format(manualDay, 'yyyy-MM-dd')}T12:00:00.000Z`, due_date_manual: true }),
        isLoading: false,
        error: null,
      })

      renderPage()

      expect(await screen.findByLabelText(deSales.invoices.draft.dueDate)).toHaveValue(
        format(manualDay, 'dd.MM.yyyy'),
      )
      await waitForDebounce()
      expect(updateMutation).not.toHaveBeenCalled()

      fireEvent.change(screen.getByLabelText(deSales.invoices.draft.dueDate), { target: { value: '' } })
      await waitFor(() => expect(updateMutation).toHaveBeenCalled())
      expect(updateMutation.mock.calls[0][0].payload.dueDate).toBeNull()
    })

    it('autosaves once a customer is picked on an otherwise complete draft', async () => {
      invoiceRef.current = invoiceWith({ customer: null })
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      renderPage()
      fireEvent.click(await screen.findByRole('button', { name: 'Select customer' }))

      await waitFor(
        () => {
          expect(updateMutation).toHaveBeenCalledWith(
            expect.objectContaining({
              id: 'inv-1',
              payload: expect.objectContaining({ customerId: 'cust-1' }),
            }),
          )
        },
        { timeout: 2000 },
      )
    })

    it('does not autosave while a line description is blank', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: '   ' } })
      await waitForDebounce()

      expect(updateMutation).not.toHaveBeenCalled()
    })

    it('does not let the last line be removed: delete is disabled with a hint, nothing is saved (AUT-1611)', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      renderPage()
      const remove = screen.getByRole('button', { name: 'Position 1 entfernen' })
      expect(remove).toBeDisabled()
      fireEvent.click(remove)
      await waitForDebounce()

      expect(screen.getByText(deSales.invoiceEditor.lineItemsTable.lastLineHint)).toBeInTheDocument()
      expect(screen.getAllByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)).toHaveLength(1)
      expect(updateMutation).not.toHaveBeenCalled()
    })

    it('keeps finalize disabled after adding a line that has no description', () => {
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: deSales.invoiceEditor.lineItemsTable.addLine }))

      expect(screen.getAllByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)).toHaveLength(2)
      expect(screen.getByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
    })

    it('fills a line from the part picked in the part search and autosaves it', async () => {
      invoiceRef.current = invoiceWith({ items: [{ ...mockInvoice.items[0], tax_rate: '10' }] })
      asMock(inventoryApi.useInventory).mockReturnValue({
        data: {
          data: [{ id: 'part-1', name: 'Bremsscheibe', sku: 'BS-1', price: 45, quantity_available: 3 }],
        },
        isLoading: false,
      })
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      renderPage()
      fireEvent.click(await screen.findByRole('button', { name: 'Teil für Position 1 suchen' }))
      fireEvent.click(await screen.findByText('Bremsscheibe'))

      expect(await screen.findByDisplayValue('Bremsscheibe')).toBeInTheDocument()
      expect(screen.getByDisplayValue('45,00')).toBeInTheDocument()
      await waitFor(
        () => {
          expect(updateMutation).toHaveBeenCalledWith(
            expect.objectContaining({
              payload: expect.objectContaining({
                items: [
                  expect.objectContaining({
                    catalogItemId: 'part-1',
                    description: 'Bremsscheibe',
                    unitPrice: 45,
                    taxRate: 20,
                  }),
                ],
              }),
            }),
          )
        },
        { timeout: 2000 },
      )
    })

    it('keeps the saved notes and catalog item in the autosave payload', async () => {
      invoiceRef.current = invoiceWith({
        notes: 'Danke für Ihren Auftrag',
        items: [{ ...mockInvoice.items[0], catalog_item_id: 'cat-9' }],
      })
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })

      await waitFor(
        () => {
          expect(updateMutation).toHaveBeenCalledWith(
            expect.objectContaining({
              payload: expect.objectContaining({
                notes: 'Danke für Ihren Auftrag',
                items: [expect.objectContaining({ catalogItemId: 'cat-9', description: 'Brake pads premium' })],
              }),
            }),
          )
        },
        { timeout: 2000 },
      )
    })

    it('sends the edited draft to the server with the finalize request', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      const finalizeMutation = vi.fn().mockResolvedValue({
        ...mockInvoice,
        status: 'FINALIZED',
        invoice_number: 'RE-2026-0001',
      })
      mockUpdate(updateMutation)
      mockFinalize(finalizeMutation)

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      openFinalizeDialog()
      confirmFinalize()

      await waitFor(() => {
        expect(finalizeMutation).toHaveBeenCalledWith('inv-1')
      })
      expect(updateMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'inv-1',
          payload: expect.objectContaining({
            items: [expect.objectContaining({ description: 'Brake pads premium' })],
          }),
        }),
      )
    })

    it('blocks finalize while the draft is still saving', async () => {
      const updateMutation = vi.fn(() => neverSettles())
      const finalizeMutation = vi.fn()
      mockUpdate(updateMutation)
      mockFinalize(finalizeMutation)

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      expect(await screen.findByText(deCommon.documentSave.saving)).toBeInTheDocument()

      openFinalizeDialog()
      confirmFinalize()

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(deSales.finalize.saving)
      })
      expect(finalizeMutation).not.toHaveBeenCalled()
    })

    it('blocks finalize after the autosave failed', async () => {
      const updateMutation = vi.fn().mockRejectedValue(
        Object.assign(new Error('api'), {
          status: 400,
          data: { statusCode: 400, code: 'SOURCE_DOCUMENT_REQUIRED' },
        }),
      )
      const finalizeMutation = vi.fn()
      mockUpdate(updateMutation)
      mockFinalize(finalizeMutation)

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      expect(await screen.findByText(deCommon.documentSave.error)).toBeInTheDocument()

      openFinalizeDialog()
      confirmFinalize()

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(deSales.finalize.autosaveError)
      })
      expect(finalizeMutation).not.toHaveBeenCalled()
    })

    it('shows the save error and skips finalize when the draft cannot be saved first', async () => {
      const updateMutation = vi.fn().mockRejectedValue(
        Object.assign(new Error('api'), {
          status: 400,
          data: { statusCode: 400, code: 'SOURCE_DOCUMENT_REQUIRED' },
        }),
      )
      const finalizeMutation = vi.fn()
      mockUpdate(updateMutation)
      mockFinalize(finalizeMutation)

      renderPage()
      openFinalizeDialog()
      confirmFinalize()

      expect(
        await screen.findByText(
          'Rechnungen ohne zugrunde liegenden Auftrag sind nicht möglich. Bitte legen Sie die Rechnung aus einem Kundenauftrag an.',
        ),
      ).toBeInTheDocument()
      expect(finalizeMutation).not.toHaveBeenCalled()
    })

    it('keeps the finalize dialog open when it is dismissed while finalizing', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      mockFinalize(vi.fn(() => neverSettles()))

      renderPage()
      openFinalizeDialog()
      confirmFinalize()

      expect(await screen.findByText(deSales.invoiceEditor.finalizeDialog.finalizing)).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })

      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    })

    it('AUT-2376: names the invoice line and tax rate that lack an accounting mapping', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      mockFinalize(
        vi.fn().mockRejectedValue(
          Object.assign(new Error('api'), {
            status: 422,
            data: {
              statusCode: 422,
              code: 'ACCOUNTING_MAPPING_INCOMPLETE',
              params: { lineNumber: '2', taxRate: '0.00' },
            },
          }),
        ),
      )

      renderPage()
      openFinalizeDialog()
      confirmFinalize()

      expect(
        await screen.findByText(
          deSales.finalize.mappingIncompleteLine.replace('{{line}}', '2').replace('{{taxRate}}', '0 %'),
        ),
      ).toBeInTheDocument()
    })

    it('clears the finalize error when the dialog is dismissed and reopened', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      mockFinalize(
        vi.fn().mockRejectedValue(
          Object.assign(new Error('api'), {
            status: 422,
            data: { statusCode: 422, code: 'ACCOUNTING_MAPPING_INCOMPLETE' },
          }),
        ),
      )

      renderPage()
      openFinalizeDialog()
      confirmFinalize()
      expect(await screen.findByText(accountingMappingIncomplete)).toBeInTheDocument()

      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: deCommon.actions.cancel }),
      )
      await waitFor(() => {
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      })
      openFinalizeDialog()

      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
      expect(screen.queryByText(accountingMappingIncomplete)).not.toBeInTheDocument()
    })

    it('shows the generic finalize error for an unexpected failure and stays on the page', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      mockFinalize(vi.fn().mockRejectedValue(new Error('network down')))

      renderPage()
      openFinalizeDialog()
      confirmFinalize()

      expect(await screen.findByText(deSales.errors.generic)).toBeInTheDocument()
      expect(toast.error).toHaveBeenCalledWith(deSales.errors.generic)
      expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('treats a finalize response without an invoice number as a failure', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      mockFinalize(
        vi.fn().mockResolvedValue({ ...mockInvoice, status: 'FINALIZED', invoice_number: null }),
      )

      renderPage()
      openFinalizeDialog()
      confirmFinalize()

      expect(await screen.findByText(deSales.errors.generic)).toBeInTheDocument()
      expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('does not autosave the draft again once finalize starts', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      mockFinalize(
        vi.fn().mockResolvedValue({ ...mockInvoice, status: 'FINALIZED', invoice_number: 'RE-2026-0001' }),
      )

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      openFinalizeDialog()
      confirmFinalize()

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-1')
      })
      await waitForDebounce()

      expect(updateMutation).toHaveBeenCalledTimes(1)
      expect(updateMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'inv-1',
          payload: expect.objectContaining({
            items: [expect.objectContaining({ description: 'Brake pads premium' })],
          }),
        }),
      )
    })

    it('does not autosave the draft again once a failed finalize starts', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      mockFinalize(vi.fn().mockRejectedValue(new Error('network down')))

      renderPage()
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      openFinalizeDialog()
      confirmFinalize()

      expect(await screen.findByText(deSales.errors.generic)).toBeInTheDocument()
      await waitForDebounce()

      expect(updateMutation).toHaveBeenCalledTimes(1)
    })

    it('AUT-3328: blocks issuing a typed year 2126 with the year reason', async () => {
      renderPage()

      fireEvent.change(await screen.findByLabelText(deSales.invoices.draft.dueDate), {
        target: { value: '01.12.2126' },
      })

      expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.dateNotes.outOfRange)
      expect(screen.getByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deSales.invoices.draft.blockReason.dateRange)
    })

    it('AUT-3328: names an unusual due date in the issue dialog and confirms it', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      const finalizeMutation = vi
        .fn()
        .mockResolvedValue({ ...mockInvoice, status: 'FINALIZED', invoice_number: 'RE-2026-0001' })
      mockFinalize(finalizeMutation)
      const farDay = addDays(new Date(), 200)

      renderPage()
      fireEvent.change(await screen.findByLabelText(deSales.invoices.draft.dueDate), {
        target: { value: format(farDay, 'dd.MM.yyyy') },
      })
      openFinalizeDialog()

      expect(screen.getByTestId('invoice-unusual-dates')).toHaveTextContent(deSales.invoices.draft.dateNotes.dueFar)
      confirmFinalize()

      await waitFor(() =>
        expect(finalizeMutation).toHaveBeenCalledWith({ invoiceId: 'inv-1', confirmUnusualDates: true }),
      )
    })

    it('sends only a due date set by hand with the finalize payload', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      mockFinalize(
        vi.fn().mockResolvedValue({ ...mockInvoice, status: 'FINALIZED', invoice_number: 'RE-2026-0001' }),
      )
      const manualDay = addDays(new Date(), 30)

      renderPage()
      fireEvent.change(await screen.findByLabelText(deSales.invoices.draft.dueDate), {
        target: { value: format(manualDay, 'dd.MM.yyyy') },
      })
      openFinalizeDialog()
      confirmFinalize()

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-1')
      })
      expect(Object.keys(updateMutation.mock.calls[0][0].payload).sort()).toEqual([
        'customerId',
        'dueDate',
        'items',
        'notes',
        'supplyDateFrom',
        'supplyDateTo',
      ])
      expect(updateMutation.mock.calls[0][0].payload.dueDate).toBe(format(manualDay, 'yyyy-MM-dd'))
    })

    it('shows the stored supply period and keeps it unchanged in the payload', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      asMock(salesApi.useInvoice).mockReturnValue({
        data: invoiceWith({ supply_date_from: '2026-08-28T00:00:00.000Z', supply_date_to: '2026-09-02T00:00:00.000Z' }),
        isLoading: false,
        error: null,
      })

      renderPage()

      expect(await screen.findByLabelText(deSales.invoices.draft.supplyDate)).toHaveValue('28.08.2026')
      expect(screen.getByLabelText(deSales.invoices.draft.supplyDateTo)).toHaveValue('02.09.2026')
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      await waitFor(() => expect(updateMutation).toHaveBeenCalled())
      expect(updateMutation.mock.calls[0][0].payload).toEqual(
        expect.objectContaining({ supplyDateFrom: '2026-08-28', supplyDateTo: '2026-09-02' }),
      )
    })

    it('defaults an empty supply date to the invoice date and autosaves a changed one', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      renderPage()

      const field = await screen.findByLabelText(deSales.invoices.draft.supplyDate)
      // The page shows the Vienna day, which is ahead of the UTC day of the test runner late at night.
      const viennaDay = formatLocalDateInZone(new Date(mockInvoice.date), 'Europe/Vienna')
      expect(field).toHaveValue(viennaDay.split('-').reverse().join('.'))
      fireEvent.change(field, { target: { value: '30.08.2026' } })

      await waitFor(() => expect(updateMutation).toHaveBeenCalled())
      expect(updateMutation.mock.calls[0][0].payload).toEqual(
        expect.objectContaining({ supplyDateFrom: '2026-08-30', supplyDateTo: null }),
      )
    })

    it('blocks finalize and shows an error when the supply end is before its start', async () => {
      renderPage()

      fireEvent.change(await screen.findByLabelText(deSales.invoices.draft.supplyDateTo), {
        target: { value: '20.09.2025' },
      })

      expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.supplyRangeInvalid)
      expect(screen.getByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
    })
  })
})
