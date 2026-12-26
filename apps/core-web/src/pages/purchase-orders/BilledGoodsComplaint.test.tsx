import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as orderApi from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { createHttpError } from '@/lib/error-utils'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/finance.json'
import { BilledGoodsComplaintDialog, useBilledGoodsComplaint } from './BilledGoodsComplaint'
import { PurchaseOrderCancelDialog } from './PurchaseOrderCancelDialog'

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
})
