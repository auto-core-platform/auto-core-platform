import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import InvoiceDraftEditPage from './InvoiceDraftEditPage'
import { deCommon } from '@/test/de-common'
import { deSales } from '@/test/de-sales'
import { chooseFromMoreMenu, openMoreMenu } from '@/test/more-menu'
import deErrors from '../../../../../locales/de/errors.json'
import deWorkshop from '../../../../../locales/de/workshop.json'

import { invoiceKeys } from '@/api/sales'
import { RecordPage } from '@/components/page/RecordPage'
import * as salesApi from '@/api/sales'
import * as salesOrdersApi from '@/api/sales-orders'
import * as inventoryApi from '@/api/inventory'
import type { Customer } from '@/api/types'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
import { triggerBlobDownload } from '@/lib/download'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { saveInvoiceDraftInOrder } from '@/api/invoice-draft-version'
import { addDays, format, parseISO } from 'date-fns'

const invoiceEditor = deSales.invoiceEditor
const draftCopy = deSales.invoices.draft
const accountingMappingIncomplete = deErrors.codes.ACCOUNTING_MAPPING_INCOMPLETE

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

// Counts how often the frame of the page is drawn.
vi.mock('@/components/page/RecordPage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/page/RecordPage')>()
  return { ...actual, RecordPage: vi.fn(actual.RecordPage) }
})
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: accessRef.role } }),
}))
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
  draft_number: 'RE-D-14',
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

describe('InvoiceDraftEditPage', () => {
  let queryClient: QueryClient
  const invoiceRef = { current: mockInvoice as typeof mockInvoice }

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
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
      error: null,
    }))
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(mockInvoice), isPending: false })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  /** An autosave that waits is sent by then. */
  const passDebounce = () => act(async () => { await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 2) })
  const lineMenu = (position: number) => deSales.orders.detail.lineMenu.replace('{{label}}', `Position ${position}`)
  const removeLine = async (position: number) => {
    const lines = lineCount()
    await chooseFromMoreMenu(lineMenu(position), deSales.orders.create.removeLineAction)
    await waitFor(() => expect(lineCount()).toBe(lines - 1))
  }
  const undoRemoval = () => {
    const undoToast = vi.mocked(toast.success).mock.calls[0]![1] as unknown as { action: { onClick: () => void } }
    act(() => undoToast.action.onClick())
  }
  const openFields = () => fireEvent.click(screen.getByRole('button', { name: draftCopy.changeAria }))
  /** A date field, opened first if needed. */
  const dateField = (label: string) => {
    if (!screen.queryByTestId('invoice-draft-fields')) openFields()
    return screen.getByLabelText(label)
  }
  /** Amount of a line in the bar. */
  const amount = (id: string) => screen.getByTestId(`document-total-${id}`).querySelector('dd')?.textContent?.replace(/\s/g, ' ')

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
    fireEvent.click(screen.getByRole('button', { name: draftCopy.finalize }))
  }

  const confirmFinalize = () => {
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: invoiceEditor.finalizeDialog.confirm }),
    )
  }

  it('AUT-4778: WHEN a price is typed THEN the bar shows the new total and the page around the lines is not drawn again', async () => {
    renderPage()
    const price = await waitFor(() => document.querySelector<HTMLInputElement>('#line-0-price')!)
    fireEvent.change(price, { target: { value: '1' } })
    const net = amount('net')
    const drawn = vi.mocked(RecordPage).mock.calls.length
    fireEvent.change(price, { target: { value: '12' } })
    expect(amount('net')).not.toBe(net)
    expect(vi.mocked(RecordPage)).toHaveBeenCalledTimes(drawn)
  })

  it('WHEN ACCOUNTING (invoice.read only) opens the draft THEN it is read-only with a notice, no issue action and no save request (AUT-2380)', async () => {
    accessRef.role = 'ACCOUNTING'
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })

    renderPage()

    expect(screen.getByTestId('invoice-draft-read-only')).toHaveTextContent(draftCopy.readOnlyNotice)
    expect(screen.getByText('Brake pads')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: draftCopy.changeAria })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: draftCopy.finalize })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: invoiceEditor.lineItemsTable.addLine })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Position 1/ })).not.toBeInTheDocument()
    expect(amount('gross')).toBe('€ 1,20')
    await passDebounce()
    expect(updateMutation).not.toHaveBeenCalled()
  })

  it('WHEN ADMIN opens the draft THEN there is no read-only notice and the issue action stays (AUT-2380)', () => {
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    renderPage()
    expect(screen.queryByTestId('invoice-draft-read-only')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeInTheDocument()
  })

  it('WHEN a note save stored a failed autosave change THEN leaving neither sends it again nor reports it (AUT-3322)', async () => {
    const updateMutation = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    const { unmount } = renderPage()
    fireEvent.change(screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder), {
      target: { value: 'Brake pads premium' },
    })
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1), { timeout: DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 4 })

    fireEvent.click(screen.getByRole('button', { name: draftCopy.internalNotesEmpty }))
    const field = screen.getByRole('textbox', { name: draftCopy.internalNotesAria })
    fireEvent.change(field, { target: { value: 'B' } })
    fireEvent.blur(field)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(draftCopy.internalNotesSaved))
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

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(draftCopy.previewUnsaved))
    expect(screen.queryByTestId('draft-preview')).not.toBeInTheDocument()
  })

  it('WHEN a line is incomplete THEN "Vorschau" sends nothing and does not open (AUT-3336)', async () => {
    const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
    asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()
    changeDescription('')

    clickPreview()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(draftCopy.previewUnsaved))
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
    await removeLine(2)
    expect(updateMutation).not.toHaveBeenCalled()

    clickPreview()
    undoRemoval()

    expect(toast.dismiss).toHaveBeenCalled()
    expect(screen.queryByDisplayValue('Discounted part')).not.toBeInTheDocument()
    // A save slower than the autosave delay: resuming autosave must neither repeat nor abort it.
    await passDebounce()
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
      reverse: async () => {
        fireEvent.change(priceField(), { target: { value: '1000' } })
        fireEvent.change(priceField(), { target: { value: '100' } })
      },
    },
    {
      edit: 'a line is removed and restored',
      reverse: async () => {
        await removeLine(2)
        undoRemoval()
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
    await reverse()
    await passDebounce()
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
    fireEvent.click(screen.getByRole('button', { name: draftCopy.internalNotesEmpty }))
    const note = screen.getByRole('textbox', { name: draftCopy.internalNotesAria })
    fireEvent.change(note, { target: { value: 'B' } })
    fireEvent.blur(note)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(draftCopy.internalNotesSaved))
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

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(draftCopy.previewUnsaved))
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

    await passDebounce()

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

    const finalizeButton = await screen.findByRole('button', { name: draftCopy.finalize })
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
      expect(toast.success).toHaveBeenCalledWith(draftCopy.finalizedSuccess)
    })
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  const numberCopy = deSales.orders.customerNumber
  const fleetInvoice = (salesOrder: object = {}) => ({
    ...mockInvoice,
    customer: { ...mockInvoice.customer, requires_order_number: true },
    sales_order: { order_number: 'SO-1', invoice_only: false, ...salesOrder },
  })
  const finalizeButton = () => within(screen.getByRole('alertdialog')).getByRole('button', { name: invoiceEditor.finalizeDialog.confirm })

  it('AUT-4910: WHEN that other recipient asks for a number THEN the draft says to change it on the order', () => {
    invoiceRef.current = fleetInvoice({ payer_order_number: null, order_number_applies: false }) as typeof mockInvoice
    renderPage()
    expect(screen.getByText(numberCopy.otherRecipient)).toBeInTheDocument()
    expect(screen.queryByTestId('customer-order-number')).toBeNull()
  })

  it('AUT-4910: WHEN the recipient asks for a number and the order has none THEN issuing needs the reason and sends it', async () => {
    invoiceRef.current = fleetInvoice() as typeof mockInvoice
    const finalizeMutation = vi.fn().mockResolvedValue({ ...mockInvoice, status: 'FINALIZED', invoice_number: 'RE-1' })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync: finalizeMutation, isPending: false })
    renderPage()
    openFinalizeDialog()
    expect(finalizeButton()).toBeDisabled()
    expect(finalizeButton()).toHaveAccessibleDescription(numberCopy.reasonNeeded)
    fireEvent.change(await screen.findByLabelText(deWorkshop.payerApproval.overrideReason), { target: { value: ' Folgt ' } })
    confirmFinalize()
    await waitFor(() => expect(finalizeMutation).toHaveBeenCalledWith({ invoiceId: 'inv-1', payerReferenceOverrideReason: 'Folgt' }))
  })

  it('AUT-4910: WHEN the order has the number THEN the dialog asks for nothing', () => {
    invoiceRef.current = fleetInvoice({ payer_order_number: 'PO-1' }) as typeof mockInvoice
    renderPage()
    openFinalizeDialog()
    expect(finalizeButton()).not.toBeDisabled()
    expect(screen.queryByTestId('payer-issue-block')).toBeNull()
  })

  it('AUT-4910: WHEN the invoice is free THEN the draft saves the number on its order and reads the invoice again', async () => {
    invoiceRef.current = { ...mockInvoice, sales_order: { order_number: 'SO-1', invoice_only: true } } as typeof mockInvoice
    const mutateAsync = vi.fn().mockResolvedValue({})
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync, isPending: false })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    renderPage()
    const card = within(screen.getByTestId('customer-order-number'))
    fireEvent.click(card.getByRole('button', { name: numberCopy.empty }))
    const field = card.getByRole('textbox', { name: numberCopy.label })
    fireEvent.change(field, { target: { value: 'PO-5' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { payerOrderNumber: 'PO-5' } }))
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: invoiceKeys.detail('inv-1') }))
  })

  it("AUT-4910: WHEN the draft goes to somebody else than the order's recipient THEN no order number card is shown", () => {
    invoiceRef.current = {
      ...mockInvoice,
      sales_order: { order_number: 'SO-1', invoice_only: true, payer_order_number: null, order_number_applies: false },
    } as typeof mockInvoice
    renderPage()
    expect(screen.queryByTestId('customer-order-number')).toBeNull()
  })

  it('labels the finalize action Finalize and offers no Print action', async () => {
    asMock(salesApi.useUpdateInvoice).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(mockInvoice),
      isPending: false,
    })

    renderPage()

    expect(await screen.findByRole('button', { name: draftCopy.finalize })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument()

    openFinalizeDialog()

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('button', { name: invoiceEditor.finalizeDialog.confirm })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument()
  })

  const apiError = (status: number, code: string, params?: Record<string, string>) =>
    Object.assign(new Error('api'), { status, data: { statusCode: status, code, params } })

  it.each([
    [
      'the letterhead is not enabled',
      () => Promise.reject(apiError(503, 'INVOICE_BRANDING_WRITER_DISABLED')),
      'Rechnungen mit Briefpapier sind in dieser Umgebung noch nicht aktiviert. Das Ausstellen ist möglich, sobald die Funktion freigeschaltet ist.',
    ],
    ['an accounting mapping is missing', () => Promise.reject(apiError(422, 'ACCOUNTING_MAPPING_INCOMPLETE')), accountingMappingIncomplete],
    [
      'the mapping of one line is missing (AUT-2376)',
      () => Promise.reject(apiError(422, 'ACCOUNTING_MAPPING_INCOMPLETE', { lineNumber: '2', taxRate: '0.00' })),
      deSales.finalize.mappingIncompleteLine.replace('{{line}}', '2').replace('{{taxRate}}', '0 %'),
    ],
    ['the draft conflicts with the current state', () => Promise.reject(apiError(409, 'HTTP_409')), 'Die Anfrage steht im Konflikt mit dem aktuellen Stand.'],
    ['the network is gone', () => Promise.reject(new Error('network down')), deSales.errors.generic],
    ['the answer has no invoice number', () => Promise.resolve({ ...mockInvoice, status: 'FINALIZED', invoice_number: null }), deSales.errors.generic],
  ])('WHEN issuing fails because %s THEN the dialog stays open and says why', async (_case, answer, message) => {
    const finalizeMutation = vi.fn(answer)
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync: finalizeMutation, isPending: false })

    renderPage()
    openFinalizeDialog()
    confirmFinalize()

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(finalizeMutation).toHaveBeenCalledWith('inv-1')
    expect(toast.error).toHaveBeenCalledWith(message)
    expect(screen.getByRole('alertdialog')).toHaveTextContent(invoiceEditor.finalizeDialog.title)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('names the tax case without an account and links to its row (AUT-4866)', async () => {
    const refusal = apiError(422, 'ACCOUNTING_MAPPING_INCOMPLETE', {
      lineNumber: '1',
      taxRate: '0.00',
      taxCase: 'REVERSE_CHARGE',
      legalEntityId: 'le-1',
    })
    asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(refusal), isPending: false })

    renderPage()
    openFinalizeDialog()
    confirmFinalize()

    expect(await screen.findByText(deErrors.taxCaseAccountMissing.REVERSE_CHARGE)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deCommon.taxCaseAccount.open })).toHaveAttribute(
      'href',
      '/settings/finance?subtab=accounting-export&legalEntityId=le-1#mapping-rev-tax_case:REVERSE_CHARGE:STANDARD:0.00',
    )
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

  describe('content, dates and issuing', () => {
    const invoiceWith = (overrides: Record<string, unknown>) =>
      ({ ...mockInvoice, ...overrides }) as typeof mockInvoice
    const neverSettles = () => new Promise<never>(() => {})
    const descriptionInput = () =>
      screen.getByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)
    const mockUpdate = (mutateAsync: ReturnType<typeof vi.fn>) =>
      asMock(salesApi.useUpdateInvoice).mockReturnValue({ mutateAsync, isPending: false })
    const mockFinalize = (mutateAsync: ReturnType<typeof vi.fn>) =>
      asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync, isPending: false })
    it.each([
      ['has no sales order', { sales_order_id: null }, draftCopy.unsupportedTitle],
      ['is a workshop draft', { sales_order_id: null, workshop_order_id: 'wo-9' }, draftCopy.unsupportedWorkshopTitle],
      ['is a vehicle sale draft', { sales_order_id: null, vehicle_sale_id: 'vs-3' }, draftCopy.unsupportedVehicleSaleTitle],
      ['is issued already', { status: 'FINALIZED' }, draftCopy.notEditableTitle],
    ])('WHEN the invoice %s THEN the page says so instead of the editor, and saves nothing', async (_case, overrides, title) => {
      const updateMutation = vi.fn()
      mockUpdate(updateMutation)
      invoiceRef.current = invoiceWith(overrides)

      const { unmount } = renderPage()

      expect(screen.getByText(title)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: draftCopy.viewInvoice })).toHaveAttribute('href', '/sales/invoices/inv-1')
      expect(screen.getByRole('link', { name: draftCopy.backToListAria })).toHaveAttribute('href', '/sales/invoices')
      expect(screen.queryByRole('button', { name: draftCopy.finalize })).not.toBeInTheDocument()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      unmount()
      expect(updateMutation).not.toHaveBeenCalled()
    })

    it.each([
      ['came from an order', {}, draftCopy.backToOrderAria, '/sales-orders/so-1'],
      ['is a free invoice (AUT-3333)', { sales_order: { order_number: 'FREE-1', invoice_only: true } }, draftCopy.backToListAria, '/sales/invoices'],
    ])('WHEN the draft %s THEN the way back leads there, below its number', (_case, overrides, label, href) => {
      invoiceRef.current = invoiceWith(overrides)

      renderPage()

      expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href)
      expect(screen.getByRole('heading', { level: 1, name: 'RE-D-14' })).toBeInTheDocument()
      expect(screen.queryByText(/FREE-1/)).not.toBeInTheDocument()
    })

    it('WHEN the draft has no customer THEN it opens with the fields, says what is missing and saves nothing', async () => {
      const updateMutation = vi.fn()
      mockUpdate(updateMutation)
      invoiceRef.current = invoiceWith({ customer: null })

      const { unmount } = renderPage()

      expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(draftCopy.blockReason.customer)
      expect(screen.getByTestId('invoice-draft-fields')).toBeInTheDocument()
      expect(screen.queryByText(draftCopy.noStreet)).not.toBeInTheDocument()
      expect(amount('gross')).toBe('€ 1,20')
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      await passDebounce()
      unmount()
      expect(updateMutation).not.toHaveBeenCalled()
    })

    it('disables finalize with a spinner while the finalize request is pending', async () => {
      asMock(salesApi.useFinalizeInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: true })

      renderPage()

      const finalizeButton = await screen.findByRole('button', { name: draftCopy.finalize })
      expect(finalizeButton).toBeDisabled()
      expect(finalizeButton.querySelector('.animate-spin')).not.toBeNull()
    })

    it('blocks finalize and explains why when the sales order is already invoiced', async () => {
      asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
        data: { id: 'so-1', status: 'INVOICED' },
        isLoading: false,
      })

      renderPage()

      const finalizeButton = await screen.findByRole('button', { name: draftCopy.finalize })
      expect(finalizeButton).toBeDisabled()
      expect(finalizeButton).toHaveAccessibleDescription(deSales.finalize.salesOrderBlocked)
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deSales.finalize.salesOrderBlocked)
    })

    it('blocks finalize without a message while the sales order is still loading', async () => {
      asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: undefined, isLoading: true })

      renderPage()

      expect(await screen.findByRole('button', { name: draftCopy.finalize })).toBeDisabled()
      expect(screen.queryByText(deSales.finalize.salesOrderBlocked)).not.toBeInTheDocument()
    })

    it('WHEN the lines are loaded THEN the bar and the line show their amounts in the Austrian format', () => {
      invoiceRef.current = invoiceWith({ items: [{ ...mockInvoice.items[0], quantity: '2', unit_price: '10', tax_rate: '20' }] })

      renderPage()

      expect([amount('net'), amount('tax-20'), amount('gross')]).toEqual(['€ 20,00', '€ 4,00', '€ 24,00'])
      expect(screen.getByRole('columnheader', { name: deSales.orders.create.columns.total })).toBeInTheDocument()
      expect(within(screen.getAllByRole('row')[1]).getByText('20,00')).toBeInTheDocument()
    })

    it('WHEN the total is below zero THEN it is written in the Austrian format, and issuing names the way out', () => {
      invoiceRef.current = invoiceWith({ items: [{ ...mockInvoice.items[0], unit_price: '-26201' }] })

      renderPage()

      expect(amount('net')).toBe('-€ 26.201,00')
      expect(within(screen.getAllByRole('row')[1]).getByText('-26.201,00')).toBeInTheDocument()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(draftCopy.blockReason.totalNegative)
    })

    it('WHEN the lines cancel each other out THEN the total is 0 and the draft is saved and can be issued', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      invoiceRef.current = invoiceWith({
        items: ['276.78', '20.08', '-1'].map((unit_price, index) => ({ ...mockInvoice.items[0], id: `line-${index}`, unit_price })),
      })
      renderPage()

      fireEvent.change(document.getElementById('line-2-price')!, { target: { value: '-296,86' } })

      expect([amount('net'), amount('tax-20'), amount('gross')]).toEqual(['€ 0,00', '€ 0,00', '€ 0,00'])
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeEnabled()
      await passDebounce()
      expect(updateMutation).toHaveBeenCalledTimes(1)
      expect(updateMutation.mock.calls[0][0].payload.items.map((item: { unitPrice: number }) => item.unitPrice)).toEqual([276.78, 20.08, -296.86])
    })

    it('WHEN a removed line is brought back THEN it stands at its old place with its discount, and nothing was sent', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      const discounted = { ...mockInvoice.items[0], description: 'Discounted part', unit_price: '100', line_discount_type: 'PERCENTAGE', line_discount_value: '10' }
      invoiceRef.current = invoiceWith({ items: [discounted, { ...mockInvoice.items[0], id: 'line-2' }] })
      const { unmount } = renderPage()
      expect(amount('net')).toBe('€ 91,00')

      await removeLine(1)
      expect(amount('net')).toBe('€ 1,00')
      await passDebounce()
      undoRemoval()

      expect(amount('net')).toBe('€ 91,00')
      expect(screen.getAllByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)[0]).toHaveValue('Discounted part')
      await passDebounce()
      unmount()
      expect(updateMutation).not.toHaveBeenCalled()
    })

    it('WHEN a line is removed and not brought back THEN leaving the page saves the draft without it', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      invoiceRef.current = invoiceWith({ items: [mockInvoice.items[0], { ...mockInvoice.items[0], id: 'line-2' }] })
      const { unmount } = renderPage()

      await removeLine(2)
      unmount()

      expect(updateMutation).toHaveBeenCalledTimes(1)
      expect(updateMutation.mock.calls[0][0].payload.items).toHaveLength(1)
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

      expect(dateField(draftCopy.dueDate)).toHaveValue(format(manualDay, 'dd.MM.yyyy'))
      await passDebounce()
      expect(updateMutation).not.toHaveBeenCalled()

      fireEvent.change(dateField(draftCopy.dueDate), { target: { value: '' } })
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
      await passDebounce()

      expect(updateMutation).not.toHaveBeenCalled()
    })

    it('WHEN only one line is left THEN its menu does not remove it and says why, and nothing is saved (AUT-1611)', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)

      const { unmount } = renderPage()
      openMoreMenu(lineMenu(1))
      const remove = await screen.findByRole('menuitem', { name: new RegExp(deSales.orders.create.removeLineAction) })
      expect(remove).toHaveAttribute('aria-disabled', 'true')
      expect(remove).toHaveTextContent(invoiceEditor.lineItemsTable.lastLineHint)
      fireEvent.click(remove)
      unmount()

      expect(toast.success).not.toHaveBeenCalled()
      expect(updateMutation).not.toHaveBeenCalled()
    })

    it('WHEN a stored date is impossible THEN the draft opens with the fields and the reason (AUT-3328)', () => {
      invoiceRef.current = invoiceWith({ due_date: '2126-12-01T12:00:00.000Z', due_date_manual: true })

      renderPage()

      expect(within(screen.getByTestId('invoice-draft-fields')).getByRole('alert')).toHaveTextContent(draftCopy.dateNotes.outOfRange)
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(draftCopy.blockReason.dateRange)
    })

    it('WHEN a date field holds a text that is no date THEN issuing and saving wait until it is corrected (AUT-3256)', async () => {
      const updateMutation = vi.fn().mockResolvedValue(mockInvoice)
      mockUpdate(updateMutation)
      renderPage()

      fireEvent.change(dateField(draftCopy.dueDate), { target: { value: '31.02.2027' } })
      fireEvent.change(descriptionInput(), { target: { value: 'Brake pads premium' } })
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(draftCopy.blockReason.invalidDate)
      await passDebounce()
      expect(updateMutation).not.toHaveBeenCalled()

      fireEvent.change(dateField(draftCopy.dueDate), { target: { value: '' } })
      expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeEnabled()
      await passDebounce()
      expect(updateMutation).toHaveBeenCalledTimes(1)
    })

    it('keeps finalize disabled after adding a line that has no description', () => {
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: invoiceEditor.lineItemsTable.addLine }))

      expect(screen.getAllByPlaceholderText(invoiceEditor.lineItemsTable.descriptionPlaceholder)).toHaveLength(2)
      expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeDisabled()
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

      expect(await screen.findByText(invoiceEditor.finalizeDialog.finalizing)).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })

      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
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
      await passDebounce()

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
      await passDebounce()

      expect(updateMutation).toHaveBeenCalledTimes(1)
    })

    it('AUT-3328: blocks issuing a typed year 2126 with the year reason', async () => {
      renderPage()

      fireEvent.change(dateField(draftCopy.dueDate), {
        target: { value: '01.12.2126' },
      })

      expect(screen.getByRole('alert')).toHaveTextContent(draftCopy.dateNotes.outOfRange)
      expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(draftCopy.blockReason.dateRange)
    })

    it('AUT-3328: names an unusual due date in the issue dialog and confirms it', async () => {
      mockUpdate(vi.fn().mockResolvedValue(mockInvoice))
      const finalizeMutation = vi
        .fn()
        .mockResolvedValue({ ...mockInvoice, status: 'FINALIZED', invoice_number: 'RE-2026-0001' })
      mockFinalize(finalizeMutation)
      const farDay = addDays(new Date(), 200)

      renderPage()
      fireEvent.change(dateField(draftCopy.dueDate), {
        target: { value: format(farDay, 'dd.MM.yyyy') },
      })
      openFinalizeDialog()

      expect(screen.getByTestId('invoice-unusual-dates')).toHaveTextContent(draftCopy.dateNotes.dueFar)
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
      fireEvent.change(dateField(draftCopy.dueDate), {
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

      expect(dateField(draftCopy.supplyDate)).toHaveValue('28.08.2026')
      expect(dateField(draftCopy.supplyDateTo)).toHaveValue('02.09.2026')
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

      const field = dateField(draftCopy.supplyDate)
      const invoiceDay = formatLocalDateInZone(new Date(mockInvoice.date), DEFAULT_TIME_ZONE)
      expect(field).toHaveValue(format(parseISO(invoiceDay), 'dd.MM.yyyy'))
      fireEvent.change(field, { target: { value: '30.08.2026' } })

      await waitFor(() => expect(updateMutation).toHaveBeenCalled())
      expect(updateMutation.mock.calls[0][0].payload).toEqual(
        expect.objectContaining({ supplyDateFrom: '2026-08-30', supplyDateTo: null }),
      )
    })

    it('blocks finalize and shows an error when the supply end is before its start', async () => {
      renderPage()

      fireEvent.change(dateField(draftCopy.supplyDateTo), {
        target: { value: '20.09.2025' },
      })

      expect(screen.getByRole('alert')).toHaveTextContent(draftCopy.supplyRangeInvalid)
      expect(screen.getByRole('button', { name: draftCopy.finalize })).toBeDisabled()
    })
  })
})
