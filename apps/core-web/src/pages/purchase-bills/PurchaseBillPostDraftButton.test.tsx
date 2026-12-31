import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import type { PurchaseInvoice } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/finance.json'
import { PurchaseBillPostDraftButton } from './PurchaseBillPostDraftButton'

registerGermanUiForTests()

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ACCOUNTING') }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = de.purchaseBills.differences
const post = vi.fn()
const sendBack = vi.fn()

function invoice(goodsCanFollow: boolean): PurchaseInvoice {
  return {
    id: 'bill-1',
    status: 'DRAFT',
    vendor_invoice_number: 'R-10',
    total_amount: '120.00',
    differences: [
      { purchaseOrderItemId: 'poi-1', vehiclePurchaseId: null, description: 'Filter', shortageQuantity: '4', priceExcess: '0.00', goodsCanFollow },
    ],
  } as unknown as PurchaseInvoice
}

function openDialog(goodsCanFollow = true) {
  render(<PurchaseBillPostDraftButton invoice={invoice(goodsCanFollow)} />)
  fireEvent.click(screen.getByRole('button', { name: de.actions.postBill }))
  return screen.getByRole('alertdialog')
}

const confirmButton = (name: string) => screen.getByRole('button', { name })

describe('posting a bill with missing goods (AUT-4594)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: post } as never)
    vi.mocked(purchaseApi.useReturnPurchaseInvoice).mockReturnValue({ mutateAsync: sendBack } as never)
  })

  it('WHEN no choice is made THEN posting is disabled with its reason and the VAT hint shows', () => {
    const dialog = openDialog()

    expect(dialog).toHaveTextContent('4 Stück noch nicht geliefert')
    expect(screen.getByTestId('input-vat-hint')).toHaveTextContent(texts.inputVat)
    expect(confirmButton(de.actions.postBill)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.chooseFirst)
  })

  it.each([
    [texts.goodsFollow, 'GOODS_FOLLOW'],
    [texts.complaint, 'COMPLAINT'],
  ])('WHEN "%s" is chosen THEN the bill is posted with that choice', async (label, choice) => {
    openDialog()
    fireEvent.click(screen.getByRole('radio', { name: label }))
    fireEvent.click(confirmButton(de.actions.postBill))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith({
        id: 'bill-1',
        acknowledgeTotalDifference: false,
        differences: [{ purchaseOrderItemId: 'poi-1', shortageChoice: choice }],
      }),
    )
  })

  it('WHEN a car is billed below its purchase price THEN posting waits for the choice (AUT-4881)', async () => {
    const car = { purchaseOrderItemId: null, vehiclePurchaseId: 'golf', description: 'VW Golf', shortageQuantity: '0', priceExcess: '-500.00', goodsCanFollow: false }
    render(<PurchaseBillPostDraftButton invoice={{ ...invoice(false), differences: [car] } as unknown as PurchaseInvoice} />)
    fireEvent.click(screen.getByRole('button', { name: de.actions.postBill }))

    expect(screen.getByRole('alertdialog')).toHaveTextContent(/500,00.*netto unter Kaufpreis/)
    expect(confirmButton(de.actions.postBill)).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: texts.priceOk }))
    fireEvent.click(confirmButton(de.actions.postBill))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith({
        id: 'bill-1',
        acknowledgeTotalDifference: false,
        differences: [{ vehiclePurchaseId: 'golf', priceChoice: 'ACCEPTED' }],
      }),
    )
  })

  it('WHEN the bill is wrong THEN it needs a reason and is returned instead of posted', async () => {
    openDialog()
    fireEvent.click(screen.getByRole('radio', { name: texts.wrongBill }))
    expect(confirmButton(texts.returnBill)).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' nie bestellt ' } })
    fireEvent.click(confirmButton(texts.returnBill))

    await waitFor(() => expect(sendBack).toHaveBeenCalledWith({ id: 'bill-1', reason: 'nie bestellt' }))
    expect(post).not.toHaveBeenCalled()
  })

  it('WHEN the order takes no more goods THEN "goods follow" is not offered', () => {
    openDialog(false)

    expect(screen.queryByRole('radio', { name: texts.goodsFollow })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: texts.complaint })).toBeInTheDocument()
  })

  it('WHEN no document is attached THEN the dialog says so and posting stays possible (AUT-3266)', () => {
    openDialog()

    expect(screen.getByTestId('post-missing-document')).toHaveTextContent(de.purchaseBills.document.postWithout)
    fireEvent.click(screen.getByRole('radio', { name: texts.complaint }))
    expect(confirmButton(de.actions.postBill)).toBeEnabled()
  })
})

describe('posting a bill with an e-invoice (AUT-4302)', () => {
  const eInvoice = de.purchaseBills.eInvoice

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: post } as never)
    vi.mocked(purchaseApi.useReturnPurchaseInvoice).mockReturnValue({ mutateAsync: sendBack } as never)
  })

  function openLinked(kind: string, difference: string, lines: object[] = []) {
    const linked = {
      ...invoice(true),
      differences: [],
      lines,
      supplier_e_invoice_receipt_id: 'receipt-1',
      e_invoice: { receipt_id: 'receipt-1', file_total: '120.00', difference, difference_kind: kind, bank_mismatch: null },
    } as unknown as PurchaseInvoice
    render(<PurchaseBillPostDraftButton invoice={linked} />)
    fireEvent.click(screen.getByRole('button', { name: de.actions.postBill }))
    return screen.getByRole('alertdialog')
  }

  it('WHEN the server calls a larger difference a rounding THEN it is posted as a rounding', async () => {
    const dialog = openLinked('ROUNDING', '0.12')

    expect(dialog).toHaveTextContent(/Rundung .*0,12/)
    // The received file is the original document.
    expect(screen.queryByTestId('post-missing-document')).not.toBeInTheDocument()
    fireEvent.click(confirmButton(de.purchaseBills.form.postRound))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith({ id: 'bill-1', acknowledgeTotalDifference: false, roundToDocumentTotal: true }),
    )
  })

  it('WHEN the total really differs THEN posting needs a reason', async () => {
    const dialog = openLinked('REASON_REQUIRED', '2.00')

    expect(dialog).toHaveTextContent(eInvoice.post.clarify)
    expect(confirmButton(de.actions.postBill)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(eInvoice.post.reasonFirst)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Rabatt laut Telefonat ' } })
    fireEvent.click(confirmButton(de.actions.postBill))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith({
        id: 'bill-1',
        acknowledgeTotalDifference: true,
        totalDifferenceReason: 'Rabatt laut Telefonat',
      }),
    )
  })

  it('WHEN a line has no order decision THEN posting is blocked with the number of lines', () => {
    openLinked('NONE', '0.00', [{ id: 'l1', assignment_open: true }, { id: 'l2', assignment_open: false }])

    expect(confirmButton(de.actions.postBill)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Noch 1 Position ohne Zuordnung')
  })
})
