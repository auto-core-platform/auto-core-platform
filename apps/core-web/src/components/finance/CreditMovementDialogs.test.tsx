import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { OffsetCreditDialog, PayoutCreditDialog, ReverseCreditDialog } from './CreditMovementDialogs'
import deFinance from '../../../../../locales/de/finance.json'

const payoutMutate = vi.hoisted(() => vi.fn())
const offsetMutate = vi.hoisted(() => vi.fn())
const reverseMutate = vi.hoisted(() => vi.fn())
const payoutOptions = vi.hoisted(() => ({
  current: { register: 'ACP_REGISTER', registers: [{ id: 'reg-1', name: 'Theke' }], paidBy: [] as string[] },
}))
const candidates = vi.hoisted(() => ({
  current: { data: [] as unknown[], isLoading: false, isError: false },
}))

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
vi.mock('@/api/useCreditMovements', () => ({
  usePayoutCredit: () => ({ mutate: payoutMutate, isPending: false }),
  useCreditPayoutOptions: () => ({ data: payoutOptions.current }),
  useOffsetCredit: () => ({ mutate: offsetMutate, isPending: false }),
  useReverseCreditMovement: () => ({ mutate: reverseMutate, isPending: false }),
  useCreditOffsetCandidates: () => candidates.current,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  candidates.current = { data: [], isLoading: false, isError: false }
  payoutOptions.current = { register: 'ACP_REGISTER', registers: [{ id: 'reg-1', name: 'Theke' }], paidBy: [] }
})

const chooseWay = (way: string) =>
  fireEvent.change(screen.getByLabelText(credit.way, { exact: false }), { target: { value: way } })
const typeReference = () =>
  fireEvent.change(screen.getByLabelText(credit.reference), { target: { value: 'Rueckzahlung' } })
const submitButton = () => screen.getByRole('button', { name: credit.payoutSubmit })

const credit = deFinance.settlement.credit

describe('PayoutCreditDialog (AUT-2945)', () => {
  it('prefills the credit, asks for a reference and pays out the full amount', () => {
    render(<PayoutCreditDialog invoiceId="inv-1" credit={140} open onOpenChange={vi.fn()} />)
    expect(screen.getByLabelText(credit.amount, { exact: false })).toHaveValue('140.00')
    const submit = screen.getByRole('button', { name: credit.payoutSubmit })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(credit.disabled.reference)
    fireEvent.change(screen.getByLabelText(credit.reference), { target: { value: 'Rueckzahlung' } })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(credit.disabled.way)
    chooseWay('BANK_TRANSFER')
    expect(submit).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.click(submit)
    expect(payoutMutate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '140.00', reference: 'Rueckzahlung', payoutWay: 'BANK_TRANSFER' }),
      expect.anything(),
    )
  })

  it('refuses an amount above the credit and says why', () => {
    render(<PayoutCreditDialog invoiceId="inv-1" credit={140} open onOpenChange={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(credit.amount, { exact: false }), { target: { value: '141' } })
    fireEvent.change(screen.getByLabelText(credit.reference), { target: { value: 'R' } })
    expect(screen.getByRole('button', { name: credit.payoutSubmit })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(credit.disabled.amount)
  })
})

describe('PayoutCreditDialog: bank transfer or register (AUT-4490)', () => {
  const show = () => render(<PayoutCreditDialog invoiceId="inv-1" credit={30} open onOpenChange={vi.fn()} />)

  it('pays out of the only ACP register in cash', () => {
    show()
    typeReference()
    chooseWay('CASH')
    fireEvent.click(submitButton())
    expect(payoutMutate).toHaveBeenCalledWith(
      expect.objectContaining({ payoutWay: 'CASH', registerId: 'reg-1' }),
      expect.anything(),
    )
  })

  it('asks for receipt number and date where the site has no ACP register', () => {
    payoutOptions.current = { register: 'OWN_REGISTER', registers: [], paidBy: [] }
    show()
    typeReference()
    chooseWay('CASH')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(credit.disabled.receipt)
    expect(screen.getByLabelText(credit.receiptNumber, { exact: false })).toBeInTheDocument()
    expect(screen.getByLabelText(credit.receiptDate, { exact: false })).toBeInTheDocument()
  })

  it('shows how the customer paid and needs a reason for another way', () => {
    payoutOptions.current = { register: 'ACP_REGISTER', registers: [{ id: 'reg-1', name: 'Theke' }], paidBy: ['CARD'] }
    show()
    typeReference()
    chooseWay('CASH')
    expect(screen.getByText(credit.paidBy.replace('{{ways}}', credit.ways.CARD))).toBeInTheDocument()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(credit.disabled.otherWay)
    fireEvent.change(screen.getByLabelText(credit.otherWayReason, { exact: false }), { target: { value: 'Karte defekt' } })
    fireEvent.click(submitButton())
    expect(payoutMutate).toHaveBeenCalledWith(
      expect.objectContaining({ payoutWay: 'CASH', reason: 'Karte defekt' }),
      expect.anything(),
    )
  })

  it('offers bank transfer only where the register cannot pay out', () => {
    payoutOptions.current = { register: 'NOT_AVAILABLE', registers: [], paidBy: [] }
    show()
    expect(screen.queryByRole('option', { name: credit.ways.CASH })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: credit.ways.BANK_TRANSFER })).toBeInTheDocument()
  })
})

describe('OffsetCreditDialog (AUT-2945)', () => {
  const open = { invoiceId: 'inv-b', invoiceNumber: 'RE-2026-0100', dueDate: null, outstanding: '90.00', suggestedAmount: '90.00' }

  it('lists open invoices, suggests the smaller amount and offsets against the choice', () => {
    candidates.current = { data: [open], isLoading: false, isError: false }
    render(<OffsetCreditDialog invoiceId="inv-a" credit={140} open onOpenChange={vi.fn()} />)
    const submit = screen.getByRole('button', { name: credit.offsetSubmit })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(credit.disabled.target)
    fireEvent.change(screen.getByLabelText(credit.target, { exact: false }), { target: { value: 'inv-b' } })
    expect(screen.getByLabelText(credit.amount, { exact: false })).toHaveValue('90.00')
    fireEvent.click(submit)
    expect(offsetMutate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '90.00', targetInvoiceId: 'inv-b' }),
      expect.anything(),
    )
  })

  it('shows the empty state without an open invoice and the error state when loading fails', () => {
    render(<OffsetCreditDialog invoiceId="inv-a" credit={140} open onOpenChange={vi.fn()} />)
    expect(screen.getByTestId('credit-no-targets')).toHaveTextContent(credit.noTargets)
    cleanup()
    candidates.current = { data: [], isLoading: false, isError: true }
    render(<OffsetCreditDialog invoiceId="inv-a" credit={140} open onOpenChange={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent(credit.loadFailed)
  })
})

describe('ReverseCreditDialog (AUT-2945)', () => {
  it('needs a reason before it reverses the booking', () => {
    render(<ReverseCreditDialog invoiceId="inv-1" paymentId="pay-1" onClose={vi.fn()} />)
    const submit = screen.getByRole('button', { name: deFinance.settlement.transfer.reverseSubmit })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deFinance.settlement.transfer.reason, { exact: false }), {
      target: { value: 'Irrtum' },
    })
    fireEvent.click(submit)
    expect(reverseMutate).toHaveBeenCalledWith({ paymentId: 'pay-1', reason: 'Irrtum' }, expect.anything())
  })
})
