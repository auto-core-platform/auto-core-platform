import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SalesOrder } from '@/api/types'
import { SalesOrderCancelDialog } from './SalesOrderCancelDialog'
import { registerOrderFlush } from './sales-order-edit-flush'

const mutateAsync = vi.fn()
const toastError = vi.fn()
const sendWish = vi.fn()
const onOrderParts = vi.hoisted(() => ({ value: [] as unknown[] }))
vi.mock('@/api/part-cancellations', () => ({
  useOnOrderParts: () => ({ data: onOrderParts.value }),
  useSendCancellationWish: () => ({ mutateAsync: sendWish }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
const downPayments = vi.hoisted(() => ({ value: [] as { status: string; received: string }[] }))
vi.mock('@/api/down-payments', () => ({
  useDownPayments: () => ({ data: downPayments.value, refetch: vi.fn() }),
}))
vi.mock('@/api/sales-orders', () => ({ useCancelSalesOrder: () => ({ mutateAsync }) }))
vi.mock('sonner', () => ({ toast: { error: (message: string) => toastError(message), success: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const order = { id: 'so-1', order_number: 'SO-2026-1' } as SalesOrder
const onOpenChange = vi.fn()
let unregister = () => {}

function submitWithReason() {
  render(<SalesOrderCancelDialog open order={order} onOpenChange={onOpenChange} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Abgesagt' } })
  const submit = screen.getByRole('button', { name: 'orders.detail.cancel.submit' })
  fireEvent.click(submit)
  fireEvent.click(submit)
}

describe('SalesOrderCancelDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue(undefined)
    onOrderParts.value = []
    downPayments.value = []
  })
  afterEach(() => unregister())

  it('says why nothing happens when the lines cannot be saved, and sends no cancel', async () => {
    unregister = registerOrderFlush(order.id, () => Promise.resolve(false))

    submitWithReason()

    expect(await screen.findByRole('alert')).toHaveTextContent('orders.detail.cancel.linesUnsaved')
    expect(mutateAsync).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('saves pending line edits first and sends one cancel for a double click', async () => {
    let finishSave: (saved: boolean) => void = () => {}
    const flush = vi.fn(() => new Promise<boolean>((resolve) => { finishSave = resolve }))
    unregister = registerOrderFlush(order.id, flush)

    submitWithReason()

    expect(flush).toHaveBeenCalledTimes(1)
    expect(mutateAsync).not.toHaveBeenCalled()
    finishSave(true)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'so-1', reason: 'Abgesagt' })
  })

  it('sends the answer for a paid down payment with the cancellation (AUT-4689)', async () => {
    downPayments.value = [{ status: 'PAID', received: '1500.00' }]
    render(<SalesOrderCancelDialog open order={order} onOpenChange={onOpenChange} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Abgesagt' } })
    const submit = screen.getByRole('button', { name: 'orders.detail.cancel.submit' })
    expect(submit).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: 'downPayments.cancel.options.PAY_BACK' }))
    fireEvent.click(submit)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(mutateAsync).toHaveBeenCalledWith({
      orderId: 'so-1',
      reason: 'Abgesagt',
      down_payment_resolution: 'PAY_BACK',
    })
  })

  it('lists a part on order and passes the wish on before cancelling (AUT-4593)', async () => {
    onOrderParts.value = [
      { purchaseOrderItemId: 'item-1', partName: 'Bremsbeläge', vendorName: 'Stahlgruber', state: 'ORDERED', expectedDate: null, quantity: '1', unit: 'pcs' },
    ]

    submitWithReason()

    expect(screen.getByTestId('on-order-parts')).toHaveTextContent('Stahlgruber')
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(sendWish).toHaveBeenCalledWith({ purchaseOrderItemIds: ['item-1'], wish: 'CANCEL' })
    expect(sendWish.mock.invocationCallOrder[0]).toBeLessThan(mutateAsync.mock.invocationCallOrder[0])
  })

  it('names the invoice and closes when the order was invoiced meanwhile', async () => {
    mutateAsync.mockRejectedValue(Object.assign(new Error('invoiced'), { status: 400, data: { code: 'SALES_ORDER_HAS_INVOICE' } }))

    submitWithReason()

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toastError).toHaveBeenCalledWith('orders.detail.cancel.hasInvoice')
  })

  it('closes when the order was handed over meanwhile (AUT-4530)', async () => {
    mutateAsync.mockRejectedValue(Object.assign(new Error('delivered'), { status: 409, data: { code: 'SALES_ORDER_ALREADY_DELIVERED' } }))

    submitWithReason()

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toastError).toHaveBeenCalled()
  })
})
