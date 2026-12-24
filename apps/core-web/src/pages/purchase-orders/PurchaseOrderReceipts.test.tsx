import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { toast } from 'sonner'
import * as purchaseOrderApi from '@/api/purchase-orders'
import type { PurchaseReceipt } from '@/api/types'
import { PurchaseOrderReceipts } from './PurchaseOrderReceipts'

registerGermanUiForTests()

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'DEMO' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
vi.mock('@/api/purchase-orders')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const receipts = deFinance.purchaseOrders.detail.receipts
const po = {
  id: 'po-1',
  status: 'PARTIAL',
  items: [{ id: 'item-1', quantity: 10, quantity_received: 6, catalog_item: { sku: 'BRK-001' } }],
}

const receipt = (over: Partial<PurchaseReceipt> = {}): PurchaseReceipt => ({
  id: 'r1',
  delivery_note_number: 'LS-4711',
  received_on: '2026-12-01',
  note: null,
  received_by: { id: 'u1', name: 'Anna Teile' },
  createdAt: '2026-12-01T09:00:00.000Z',
  lines: [{ purchase_order_item_id: 'item-1', quantity: 4 }],
  reversed: null,
  reversal_block: null,
  ...over,
})

/** The 409 the API answers when the goods are used up meanwhile. */
const refusal = () =>
  Object.assign(new Error('Conflict'), { status: 409, data: { code: 'PURCHASE_RECEIPT_REVERSAL_CONSUMED' } })
const refusalText = 'Die Ware dieses Wareneingangs ist schon verbraucht, reserviert oder umgelagert.'

const reverse = vi.fn()
const correct = vi.fn()

function renderCard(data: PurchaseReceipt[], url = '/purchase-orders/po-1') {
  const serve = (next: PurchaseReceipt[]) =>
    vi.mocked(purchaseOrderApi.usePurchaseOrderReceipts).mockReturnValue({ data: next, isLoading: false, isError: false } as never)
  serve(data)
  const card = () => (
    <MemoryRouter initialEntries={[url]}>
      <PurchaseOrderReceipts po={po as never} />
    </MemoryRouter>
  )
  const view = render(card())
  return {
    /** A refetch brought new receipts. */
    refetch: (next: PurchaseReceipt[]) => {
      serve(next)
      view.rerender(card())
    },
  }
}

beforeEach(() => {
  roleMock.role = 'ADMIN'
  reverse.mockReset().mockResolvedValue(undefined)
  correct.mockReset().mockResolvedValue(undefined)
  vi.mocked(purchaseOrderApi.useReverseReceipt).mockReturnValue({ mutateAsync: reverse, isPending: false } as never)
  vi.mocked(purchaseOrderApi.useCorrectReceipt).mockReturnValue({ mutateAsync: correct, isPending: false } as never)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('goods receipt reversal and correction (AUT-3287)', () => {
  it('reverses a receipt only with a reason and says why the button is disabled', async () => {
    renderCard([receipt()])
    fireEvent.click(screen.getByRole('button', { name: receipts.reverse }))
    const dialog = screen.getByTestId('po-reverse-receipt-dialog')
    const submit = within(dialog).getByRole('button', { name: receipts.reverse })
    expect(submit).toBeDisabled()
    expect(within(dialog).getByText(receipts.reasonRequired)).toBeInTheDocument()

    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' Falsche Menge ' } })
    fireEvent.click(submit)

    await waitFor(() => expect(reverse).toHaveBeenCalledWith({ orderId: 'po-1', receiptId: 'r1', reason: 'Falsche Menge' }))
    expect(toast.success).toHaveBeenCalledWith(receipts.reversedDone)
  })

  it('keeps the dialog open and shows the server refusal', async () => {
    reverse.mockRejectedValue(refusal())
    renderCard([receipt()])
    fireEvent.click(screen.getByRole('button', { name: receipts.reverse }))
    const dialog = screen.getByTestId('po-reverse-receipt-dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Falsch' } })
    fireEvent.click(within(dialog).getByRole('button', { name: receipts.reverse }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusalText))
    expect(screen.getByTestId('po-reverse-receipt-dialog')).toBeInTheDocument()
  })

  const second = () => receipt({ id: 'r2', delivery_note_number: 'LS-4712' })
  const consumed = () => receipt({ reversal_block: 'PURCHASE_RECEIPT_REVERSAL_CONSUMED' })

  it('keeps the refused receipt in the dialog and never moves to another one', async () => {
    const view = renderCard([receipt(), second()])
    reverse.mockImplementation(async () => {
      view.refetch([consumed(), second()])
      throw refusal()
    })
    fireEvent.click(screen.getAllByRole('button', { name: receipts.reverse })[0])
    const dialog = screen.getByTestId('po-reverse-receipt-dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Falsch' } })
    const submit = within(dialog).getByRole('button', { name: receipts.reverse })
    fireEvent.click(submit)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusalText))
    expect(within(dialog).getByText(receipts.block.PURCHASE_RECEIPT_REVERSAL_CONSUMED)).toBeInTheDocument()
    expect(within(dialog).getByRole('combobox')).toHaveTextContent('LS-4711')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Falsch')
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(reverse.mock.calls.map(([call]) => call.receiptId)).toEqual(['r1'])
  })

  it('pins the preselected only receipt when a refetch blocks it and brings another', () => {
    const view = renderCard([receipt()], '/purchase-orders/po-1?action=purchaseOrder.reverseReceipt')
    const dialog = screen.getByTestId('po-reverse-receipt-dialog')
    view.refetch([consumed(), second()])
    expect(within(dialog).getByRole('combobox')).toHaveTextContent('LS-4711')
    expect(within(dialog).getByRole('button', { name: receipts.reverse })).toBeDisabled()
  })

  it('keeps the input of a correction when its receipt is reversed meanwhile', () => {
    const view = renderCard([receipt(), second()])
    fireEvent.click(screen.getAllByRole('button', { name: receipts.correct })[0])
    const dialog = screen.getByTestId('po-correct-receipt-dialog')
    fireEvent.change(within(dialog).getByDisplayValue('LS-4711'), { target: { value: 'LS-9' } })
    view.refetch([
      receipt({
        reversal_block: 'PURCHASE_RECEIPT_ALREADY_REVERSED',
        reversed: { at: '2026-12-02T09:00:00.000Z', reason: 'Falsch', by: null },
      }),
      second(),
    ])
    expect(within(dialog).getByDisplayValue('LS-9')).toBeInTheDocument()
    expect(within(dialog).getByText(receipts.block.PURCHASE_RECEIPT_ALREADY_REVERSED)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: receipts.save })).toBeDisabled()
  })

  it.each([
    'PURCHASE_RECEIPT_REVERSAL_CONSUMED',
    'PURCHASE_RECEIPT_REVERSAL_INVOICED',
    'PURCHASE_RECEIPT_REVERSAL_UNLINKED',
    'PURCHASE_ORDER_CANCELLED_READ_ONLY',
  ] as const)('locks the reversal with the reason %s under the button', (block) => {
    renderCard([receipt({ reversal_block: block })])
    const button = screen.getByRole('button', { name: receipts.reverse })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(receipts.block[block])
    expect(screen.getByRole('button', { name: receipts.correct })).toBeEnabled()
  })

  it('shows a reversed receipt with person and reason and offers no action', () => {
    renderCard([
      receipt({
        reversal_block: 'PURCHASE_RECEIPT_ALREADY_REVERSED',
        reversed: { at: '2026-12-02T09:00:00.000Z', reason: 'Falsche Menge', by: { id: 'u2', name: 'Ben Lager' } },
      }),
    ])
    expect(screen.getByText(receipts.reversedBadge)).toBeInTheDocument()
    expect(screen.getByText('Ben Lager: Falsche Menge')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: receipts.reverse })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: receipts.correct })).not.toBeInTheDocument()
  })

  it('corrects the delivery note and sends only the changed field', async () => {
    renderCard([receipt()])
    fireEvent.click(screen.getByRole('button', { name: receipts.correct }))
    const dialog = screen.getByTestId('po-correct-receipt-dialog')
    expect(within(dialog).getByRole('button', { name: receipts.save })).toBeDisabled()
    expect(within(dialog).getByText(receipts.noChange)).toBeInTheDocument()

    fireEvent.change(within(dialog).getByDisplayValue('LS-4711'), { target: { value: 'LS-4712' } })
    fireEvent.click(within(dialog).getByRole('button', { name: receipts.save }))

    await waitFor(() =>
      expect(correct).toHaveBeenCalledWith({ orderId: 'po-1', receiptId: 'r1', changes: { deliveryNoteNumber: 'LS-4712' } }),
    )
  })

  it('sends no correction while the receipt date text is no date (AUT-3256)', () => {
    renderCard([receipt()])
    fireEvent.click(screen.getByRole('button', { name: receipts.correct }))
    const dialog = screen.getByTestId('po-correct-receipt-dialog')
    const date = dialog.querySelector<HTMLInputElement>('input[data-date-field]')!
    fireEvent.change(within(dialog).getByDisplayValue('LS-4711'), { target: { value: 'LS-4712' } })
    fireEvent.change(date, { target: { value: '31.11.2026' } })
    fireEvent.blur(date)

    fireEvent.click(within(dialog).getByRole('button', { name: receipts.save }))

    expect(correct).not.toHaveBeenCalled()
    expect(date).toHaveValue('31.11.2026')
    expect(date).toHaveFocus()
  })

  it('opens the dialog from the Cmd+K link with the only receipt preselected', () => {
    renderCard([receipt()], '/purchase-orders/po-1?action=purchaseOrder.reverseReceipt')
    expect(screen.getByTestId('po-reverse-receipt-dialog')).toBeInTheDocument()
  })

  it('says so when the Cmd+K link finds no receipt', () => {
    renderCard([], '/purchase-orders/po-1?action=purchaseOrder.correctReceipt')
    expect(within(screen.getByTestId('po-correct-receipt-dialog')).getByText(receipts.none)).toBeInTheDocument()
  })

  it('offers no action to a member who may not receive goods', () => {
    roleMock.role = 'DEMO'
    renderCard([receipt()])
    expect(screen.queryByRole('button', { name: receipts.reverse })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: receipts.correct })).not.toBeInTheDocument()
  })
})
