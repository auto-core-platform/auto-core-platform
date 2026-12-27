import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import DeliveryReceiptPage from './DeliveryReceiptPage'

registerGermanUiForTests()

const api = vi.hoisted(() => ({
  vendors: {} as Record<string, unknown>,
  delivery: {} as Record<string, unknown>,
  mutate: vi.fn(),
}))
vi.mock('@/api/purchase-deliveries', () => ({
  useDeliveryVendors: () => api.vendors,
  useOpenDelivery: () => api.delivery,
  useReceiveDelivery: () => ({ mutate: api.mutate, isPending: false, isPaused: false }),
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [], isLoading: false }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const incoming = deFinance.purchaseOrders.incoming
const line = (id: string, sku: string) => ({
  id,
  catalog_item_id: `cat-${id}`,
  catalog_item: { sku, name: `Teil ${sku}` },
  quantity: 2,
  quantity_received: 0,
  unit_cost: '1.00',
})
const delivery = {
  orders: [
    { id: 'po-1', order_number: 'PO-2026-0001', createdAt: '2026-01-05T09:00:00.000Z', items: [line('i1', 'AAA-1')] },
    { id: 'po-2', order_number: 'PO-2026-0002', createdAt: '2026-01-07T09:00:00.000Z', items: [line('i2', 'BBB-2'), line('i3', 'CCC-3')] },
  ],
  targets: { warehouses: [], bins: [] },
}

const renderPage = (url = '/purchase-orders/delivery?vendorId=v1') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <DeliveryReceiptPage />
    </MemoryRouter>,
  )
const scanField = () => screen.getByRole('textbox', { name: deFinance.purchaseOrders.detail.receiveDialog.scanLabel })
const scan = (code: string) => {
  fireEvent.change(scanField(), { target: { value: code } })
  fireEvent.keyDown(scanField(), { key: 'Enter' })
}
const confirm = () => screen.getByRole('button', { name: deFinance.actions.confirmReceipt })

beforeEach(() => {
  vi.clearAllMocks()
  api.vendors = { data: [{ id: 'v1', name: 'Nordstern', openOrders: 2 }], isLoading: false, isError: false }
  api.delivery = { data: delivery, isLoading: false, isError: false }
})
afterEach(cleanup)

describe('AUT-3300: Lieferung einbuchen', () => {
  it('WHEN goods of two orders are scanned THEN one delivery with one delivery note books both', () => {
    api.mutate.mockImplementation((_request, options) => options.onSuccess())
    renderPage()
    expect(screen.getByText('Bestellung PO-2026-0001')).toBeInTheDocument()
    expect(scanField()).toHaveFocus()
    scan('AAA-1')
    scan('BBB-2')
    scan('BBB-2')
    fireEvent.change(screen.getByRole('textbox', { name: /^EK .*AAA-1/ }), { target: { value: '2,50' } })
    fireEvent.change(screen.getByLabelText(deFinance.purchaseOrders.detail.receiveDialog.deliveryNoteNumber), {
      target: { value: 'LS-9' },
    })
    fireEvent.click(confirm())

    expect(api.mutate).toHaveBeenCalledTimes(1)
    expect(api.mutate.mock.calls[0][0]).toMatchObject({
      vendorId: 'v1',
      deliveryNoteNumber: 'LS-9',
      orders: [
        { orderId: 'po-1', items: [{ itemId: 'i1', quantity: 1, unitCost: 2.5 }] },
        { orderId: 'po-2', items: [{ itemId: 'i2', quantity: 2 }] },
      ],
      idempotencyKey: expect.any(String),
    })
    expect(screen.getByRole('textbox', { name: /Empfangsmenge AAA-1/ })).toHaveValue('')
  })

  const sentKeys = () => api.mutate.mock.calls.map(([request]) => request.idempotencyKey)

  it('WHEN a second delivery is booked without leaving the page THEN it gets its own key', () => {
    api.mutate.mockImplementation((_request, options) => options.onSuccess())
    renderPage()
    for (let i = 0; i < 2; i += 1) {
      scan('AAA-1')
      fireEvent.click(confirm())
    }
    expect(api.mutate).toHaveBeenCalledTimes(2)
    expect(new Set(sentKeys()).size).toBe(2)
  })

  it('WHEN the answer is lost THEN the repeat keeps the key, and a used key starts over with a new one', () => {
    api.mutate.mockImplementationOnce((_request, options) => options.onError(new Error('offline')))
    api.mutate.mockImplementationOnce((_request, options) =>
      options.onError(Object.assign(new Error('used'), { status: 422, data: { code: 'IDEMPOTENCY_KEY_REUSED' } })),
    )
    renderPage()
    scan('AAA-1')
    fireEvent.click(confirm())
    fireEvent.click(confirm())
    expect(sentKeys()[1]).toBe(sentKeys()[0])
    expect(screen.getByRole('textbox', { name: /Empfangsmenge AAA-1/ })).toHaveValue('')

    scan('AAA-1')
    fireEvent.click(confirm())
    expect(sentKeys()[2]).not.toBe(sentKeys()[0])
  })

  it('WHEN the delivery date is before the newest order with goods THEN the page says so', () => {
    renderPage()
    scan('AAA-1')
    fireEvent.change(screen.getByLabelText(deFinance.purchaseOrders.detail.receiveDialog.receivedOn), {
      target: { value: '06.01.2026' },
    })
    fireEvent.blur(screen.getByLabelText(deFinance.purchaseOrders.detail.receiveDialog.receivedOn))
    expect(screen.queryByText(/Vor dem Bestelldatum/)).not.toBeInTheDocument()
    scan('BBB-2')
    expect(screen.getByText('Vor dem Bestelldatum (07.01.2026)')).toBeInTheDocument()
  })

  it('WHEN booking fails THEN the error is shown and the quantities stay', () => {
    api.mutate.mockImplementation((_request, options) => options.onError(new Error('boom')))
    renderPage()
    scan('CCC-3')
    fireEvent.click(confirm())
    expect(toast.error).toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: /Empfangsmenge CCC-3/ })).toHaveValue('1')
  })

  it('WHEN no quantity is entered THEN the button is disabled with its reason', () => {
    renderPage()
    expect(confirm()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.purchaseOrders.detail.receiveDialog.quantityRequired)
  })

  it('WHEN no supplier has open orders THEN the page says so', () => {
    api.vendors = { data: [], isLoading: false, isError: false }
    api.delivery = { data: undefined, isLoading: false, isError: false }
    renderPage('/purchase-orders/delivery')
    expect(screen.getByText(incoming.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.confirmReceipt })).not.toBeInTheDocument()
  })

  it('WHEN loading fails THEN the page says so', () => {
    api.delivery = { data: undefined, isLoading: false, isError: true }
    renderPage()
    expect(screen.getByText(incoming.loadError)).toBeInTheDocument()
  })
})
