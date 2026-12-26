import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as orderApi from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { createHttpError } from '@/lib/error-utils'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/finance.json'
import { BilledGoodsComplaintDialog, useBilledGoodsComplaint } from './BilledGoodsComplaint'
import { PurchaseOrderCancelDialog } from './PurchaseOrderCancelDialog'
import { usePurchaseOrderLineEditing } from './usePurchaseOrderLineEditing'

registerGermanUiForTests()

vi.mock('@/api/purchase-orders')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = de.purchaseBills.differences
const cancel = vi.fn()
const refusal = createHttpError('refused', 409, {
  code: 'PURCHASE_ORDER_BILLED_NOT_RECEIVED',
  params: { quantity: '4' },
} as never)
const order = { id: 'po-1', order_number: 'PO-1', status: 'SENT', items: [] } as unknown as PurchaseOrder

describe('cancelling billed goods that did not arrive (AUT-4594)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(orderApi.useCancelPurchaseOrder).mockReturnValue({ mutateAsync: cancel, isPending: false } as never)
  })

  it('WHEN the order has billed, missing goods THEN it is only cancelled with a complaint', async () => {
    cancel.mockRejectedValueOnce(refusal).mockResolvedValueOnce({})
    const close = vi.fn()
    render(<PurchaseOrderCancelDialog open onOpenChange={close} po={order} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Lieferant liefert nicht' } })
    const submit = screen.getByRole('button', { name: de.purchaseOrders.detail.cancel.submit })
    fireEvent.click(submit)

    await screen.findByTestId('po-cancel-complaint')
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.chooseComplaint)

    fireEvent.click(screen.getByRole('checkbox', { name: texts.openComplaint }))
    fireEvent.click(submit)

    await waitFor(() => expect(close).toHaveBeenCalledWith(false))
    expect(cancel).toHaveBeenLastCalledWith({
      id: 'po-1',
      reason: 'Lieferant liefert nicht',
      complaintForBilledGoods: true,
    })
  })

  function LineChange({ error, retry }: { error: unknown; retry: () => void }) {
    const complaint = useBilledGoodsComplaint()
    return (
      <>
        <button type="button" onClick={() => complaint.offer(error, retry)}>change</button>
        <BilledGoodsComplaintDialog complaint={complaint} />
      </>
    )
  }

  it('WHEN a line change is refused for billed goods THEN the complaint is offered and repeats it', () => {
    const retry = vi.fn()
    render(<LineChange error={refusal} retry={retry} />)
    fireEvent.click(screen.getByRole('button', { name: 'change' }))
    fireEvent.click(screen.getByRole('button', { name: texts.openComplaint }))

    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('WHEN a line change fails for another reason THEN no complaint is offered', () => {
    render(<LineChange error={new Error('offline')} retry={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'change' }))

    expect(screen.queryByTestId('billed-goods-complaint')).not.toBeInTheDocument()
  })

  async function refusedQuantityChange(save: ReturnType<typeof vi.fn>) {
    vi.mocked(orderApi.useUpdatePOItem).mockReturnValue({ mutateAsync: save } as never)
    const item = { id: 'item-1', quantity: 10, quantity_received: 0, catalog_item: { unit: 'pcs' } }
    const po = { ...order, items: [item] } as unknown as PurchaseOrder
    const hook = renderHook(() => usePurchaseOrderLineEditing(po, 'po-1'))
    act(() => hook.result.current.startEditing(po.items[0]))
    act(() => hook.result.current.changeEditingQty('6'))
    act(() => hook.result.current.commitEditingQty('item-1'))
    await waitFor(() => expect(hook.result.current.complaint.pending).not.toBeNull())
    await waitFor(() => expect(hook.result.current.saveStatus).toBe('error'))
    expect(toast.error).not.toHaveBeenCalled()
    return hook
  }

  const tabCloseIsHeld = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

  it('WHEN the quantity is saved with a complaint THEN nothing counts as unsaved', async () => {
    const save = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce({})
    const hook = await refusedQuantityChange(save)

    act(() => hook.result.current.complaint.accept())

    await waitFor(() => expect(hook.result.current.saveStatus).toBe('saved'))
    expect(save).toHaveBeenLastCalledWith({
      orderId: 'po-1',
      itemId: 'item-1',
      updates: { quantity: 6, complaintForBilledGoods: true },
    })
    expect(tabCloseIsHeld()).toBe(false)
    expect(await hook.result.current.flushPendingEdit()).not.toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN the save with a complaint fails THEN the user is told', async () => {
    const save = vi.fn().mockRejectedValueOnce(refusal).mockRejectedValueOnce(new Error('offline'))
    const hook = await refusedQuantityChange(save)

    act(() => hook.result.current.complaint.accept())

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Speichern fehlgeschlagen', expect.anything()))
    expect(hook.result.current.saveStatus).toBe('error')
  })

  it('WHEN the complaint is left THEN the discarded change does not count as unsaved', async () => {
    const hook = await refusedQuantityChange(vi.fn().mockRejectedValueOnce(refusal))

    act(() => hook.result.current.complaint.close())

    await waitFor(() => expect(hook.result.current.saveStatus).toBe('saved'))
    expect(tabCloseIsHeld()).toBe(false)
    expect(await hook.result.current.flushPendingEdit()).not.toBe(false)
  })
})
