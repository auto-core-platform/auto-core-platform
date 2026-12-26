import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as directReceiptApi from '@/api/direct-receipt'
import * as inventoryApi from '@/api/inventory'
import * as locationsApi from '@/api/locations'
import * as vendorApi from '@/api/vendors'
import * as workshopApi from '@/api/workshop'
import DirectReceiptPage from './DirectReceiptPage'

vi.mock('@/api/direct-receipt')
vi.mock('@/api/inventory')
vi.mock('@/api/locations')
vi.mock('@/api/vendors')
vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

const vendor = { id: 'vendor-1', name: 'Birner', account_number: 'K-1', supportedBrands: [] }
const hose = { id: 'part-1', sku: 'KS-100', name: 'Kühlerschlauch', unit: 'pcs' }
const job = {
  id: 'ws-1',
  order_number: 'WO-7',
  status: 'IN_PROGRESS',
  customer: { type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe' },
  vehicle: { plate: 'W-1' },
}
const openLine = {
  catalogItemId: 'part-1',
  purchaseOrderItemId: 'poi-1',
  purchaseOrderId: 'po-1',
  orderNumber: 'PO-1',
  openQuantity: 1,
  jobOrderNumber: null,
  salesOrderNumber: null,
  unitCost: null,
}

const checkMutate = vi.fn()
const createMutate = vi.fn()

function answerCheck(result: Partial<directReceiptApi.DirectReceiptCheck> = {}) {
  checkMutate.mockImplementation((_body, options: { onSuccess: (value: unknown) => void }) =>
    options.onSuccess({ duplicate: null, openLines: [], ...result }),
  )
}

const renderPage = (url = '/purchase-orders/without-order') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/purchase-orders/without-order" element={<DirectReceiptPage />} />
          <Route path="/purchase-orders/:id" element={<p>order-detail</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

const submitButton = () => screen.getByRole('button', { name: 'Ware buchen' })

function fillReceipt() {
  fireEvent.click(screen.getByRole('option', { name: /Birner/ }))
  fireEvent.change(screen.getByLabelText(/Lieferschein-Nr/), { target: { value: ' LS-1 ' } })
  fireEvent.change(screen.getByLabelText('Teil hinzufügen'), { target: { value: 'Schlauch' } })
  fireEvent.click(screen.getByRole('button', { name: /Kühlerschlauch/ }))
}

const bookedLines = () => (createMutate.mock.calls[0][0] as { payload: directReceiptApi.DirectReceiptPayload }).payload

describe('DirectReceiptPage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [vendor] }, isLoading: false })
    asMock(locationsApi.useLocations).mockReturnValue({ data: [] })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [hose] }, isFetching: false })
    asMock(workshopApi.useWorkshopOrder).mockImplementation((id: string) => ({ data: id ? job : undefined }))
    asMock(workshopApi.useWorkshopOrders).mockReturnValue({ data: { data: [job] }, isFetching: false })
    asMock(directReceiptApi.useCheckDirectReceipt).mockReturnValue({ mutate: checkMutate, isPending: false })
    asMock(directReceiptApi.useCreateDirectReceipt).mockReturnValue({ mutate: createMutate, isPending: false })
    answerCheck()
  })

  it('says what is missing under the disabled button, one reason at a time', () => {
    renderPage()
    expect(submitButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Lieferant wählen')
    fireEvent.click(screen.getByRole('option', { name: /Birner/ }))
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Lieferschein-Nr. eingeben')
    fireEvent.change(screen.getByLabelText(/Lieferschein-Nr/), { target: { value: 'LS-1' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Teil hinzufügen')
  })

  it('books a part without a price for the job of the link and opens the order', async () => {
    createMutate.mockImplementation((_input, options: { onSuccess: (value: unknown) => void }) =>
      options.onSuccess({ orders: [{ id: 'po-new', orderNumber: 'PO-9' }] }),
    )
    renderPage('/purchase-orders/without-order?workshopOrderId=ws-1')
    expect(await screen.findByTestId('direct-job')).toHaveTextContent('WO-7 · Jane Doe · W-1')
    fillReceipt()
    fireEvent.click(submitButton())

    expect(bookedLines()).toMatchObject({
      vendorId: 'vendor-1',
      deliveryNoteNumber: 'LS-1',
      workshopOrderId: 'ws-1',
      lines: [{ catalogItemId: 'part-1', quantity: 1, unitCost: undefined, purchaseOrderItemId: undefined }],
    })
    expect(toast.success).toHaveBeenCalledWith('Gebucht: PO-9')
    expect(screen.getByText('order-detail')).toBeInTheDocument()
  })

  it('AUT-4351: searches every part for a supplier without brands', () => {
    renderPage()
    fillReceipt()
    expect(inventoryApi.useInventory).toHaveBeenCalledWith({ search: 'Schlauch', vendorId: undefined, pageSize: 8 }, { enabled: true })
    expect(inventoryApi.useInventory).not.toHaveBeenCalledWith(expect.objectContaining({ notVendorId: 'vendor-1' }), { enabled: true })
  })

  it('AUT-4351: offers other brands too, warns on booking and books after the confirmation', () => {
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [{ ...vendor, supportedBrands: [{ id: 1, name: 'Bosch' }] }] }, isLoading: false })
    const wiper = { id: 'part-2', sku: 'OTH-1', name: 'Wischer', unit: 'pcs', brand: 'Mann' }
    asMock(inventoryApi.useInventory).mockImplementation((params: { notVendorId?: string }) => ({
      data: { data: params.notVendorId ? [wiper] : [hose] },
      isFetching: false,
    }))
    createMutate.mockImplementation((input: { payload: { confirmOtherBrands?: boolean } }, options: { onError: (error: Error) => void }) => {
      if (!input.payload.confirmOtherBrands) options.onError(Object.assign(new Error('refused'), {
        status: 400,
        data: { code: 'VENDOR_BRAND_NOT_SUPPORTED', vendorName: 'Birner', brandName: 'Mann', itemNo: 'OTH-1' },
      }))
    })
    renderPage()
    fireEvent.click(screen.getByRole('option', { name: /Birner/ }))
    fireEvent.change(screen.getByLabelText(/Lieferschein-Nr/), { target: { value: 'LS-1' } })
    fireEvent.change(screen.getByLabelText('Teil hinzufügen'), { target: { value: 'Wisch' } })
    fireEvent.click(screen.getByRole('button', { name: /Wischer.*Mann/ }))
    fireEvent.click(submitButton())
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Birner.*Mann.*OTH-1/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trotzdem bestellen' }))
    expect((createMutate.mock.calls.at(-1)![0] as { payload: directReceiptApi.DirectReceiptPayload }).payload.confirmOtherBrands).toBe(true)
  })

  it('takes the typed price and refuses an unreadable quantity', () => {
    renderPage()
    fillReceipt()
    fireEvent.change(screen.getByLabelText(/^Menge/), { target: { value: '0' } })
    expect(submitButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Menge oder Preis prüfen')
    fireEvent.change(screen.getByLabelText(/^Menge/), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('EK netto, optional'), { target: { value: '9,50' } })
    fireEvent.click(submitButton())
    expect(bookedLines().lines).toEqual([{ catalogItemId: 'part-1', quantity: 2, unitCost: 9.5, purchaseOrderItemId: undefined }])
  })

  it('asks before booking a part of an open order and proposes that order', () => {
    answerCheck({ openLines: [openLine] })
    renderPage()
    fillReceipt()
    fireEvent.click(submitButton())

    expect(createMutate).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Gehört das zu einer Bestellung?' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'PO-1 · offen 1' })).toBeChecked()
    fireEvent.click(screen.getAllByRole('button', { name: 'Ware buchen' }).at(-1)!)
    expect(bookedLines().lines[0].purchaseOrderItemId).toBe('poi-1')
  })

  it('proposes a new order when the open line is for another job, and says why it does not serve this one', async () => {
    answerCheck({ openLines: [{ ...openLine, jobOrderNumber: 'WO-1' }] })
    renderPage('/purchase-orders/without-order?workshopOrderId=ws-1')
    await screen.findByTestId('direct-job')
    fillReceipt()
    fireEvent.click(submitButton())

    expect(screen.getByRole('radio', { name: 'Neue Bestellung' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'PO-1 · offen 1 · für Auftrag WO-1' }))
    expect(screen.getByText('Wird nicht für den Auftrag reserviert')).toBeInTheDocument()
  })

  it('proposes a new order instead of a line for a customer order, and names that order', async () => {
    answerCheck({ openLines: [{ ...openLine, salesOrderNumber: 'SO-3' }] })
    renderPage('/purchase-orders/without-order?workshopOrderId=ws-1')
    await screen.findByTestId('direct-job')
    fillReceipt()
    fireEvent.click(submitButton())

    expect(screen.getByRole('radio', { name: 'Neue Bestellung' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'PO-1 · offen 1 · Kundenauftrag SO-3' }))
    expect(screen.getByText('Wird nicht für den Auftrag reserviert')).toBeInTheDocument()
  })

  it('says that the order price applies when the typed one differs', () => {
    answerCheck({ openLines: [{ ...openLine, unitCost: 7 }] })
    renderPage()
    fillReceipt()
    fireEvent.change(screen.getByLabelText('EK netto, optional'), { target: { value: '9,50' } })
    fireEvent.click(submitButton())
    expect(screen.getByText(/Es gilt der Bestellpreis/)).toHaveTextContent('7,00')
  })

  it('warns about a delivery note that was booked before and books nothing when cancelled', async () => {
    answerCheck({ duplicate: { purchaseOrderId: 'po-1', orderNumber: 'PO-1', receivedOn: '2026-12-01' } })
    renderPage()
    fillReceipt()
    fireEvent.click(submitButton())

    expect(screen.getByRole('alert')).toHaveTextContent('wurde am 01.12.2026 auf PO-1 gebucht')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(createMutate).not.toHaveBeenCalled()
  })

  it('reports a failed booking and keeps the typed receipt', () => {
    createMutate.mockImplementation((_input, options: { onError: (error: unknown) => void }) =>
      options.onError(new Error('Auftrag hat keine Position')),
    )
    renderPage()
    fillReceipt()
    fireEvent.click(submitButton())
    expect(toast.error).toHaveBeenCalledWith('Ware konnte nicht gebucht werden')
    expect(screen.getByLabelText(/Lieferschein-Nr/)).toHaveValue(' LS-1 ')
  })

  it('says so when no part matches the search', () => {
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isFetching: false })
    renderPage()
    fireEvent.click(screen.getByRole('option', { name: /Birner/ }))
    fireEvent.change(screen.getByLabelText('Teil hinzufügen'), { target: { value: 'xyz' } })
    expect(screen.getByText('Kein passendes Teil')).toBeInTheDocument()
  })
})
