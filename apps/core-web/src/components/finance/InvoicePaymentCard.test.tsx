import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, renderHook, screen, within } from '@testing-library/react'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { todayInputValue } from '@/lib/date-utils'
import { renderInvoicePayments } from '@/test/invoice-payments-on-page'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import deFinance from '../../../../../locales/de/finance.json'

import type { BankPaymentHistoryItem, SettlementResponse } from '@/api/useInvoiceSettlement'

const recordMutate = vi.hoisted(() => vi.fn())
const reverseMutate = vi.hoisted(() => vi.fn())
const reverseExternalMutate = vi.hoisted(() => vi.fn())
let currentAccess: Access = accessForRole('OWNER')
let currentSettlement: SettlementResponse | undefined

let bankEnabled = true
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { bankReconciliationEnabled: bankEnabled } }),
}))
vi.mock('@/api/useInvoiceSettlement', async (original) => ({
  ...(await original<typeof import('@/api/useInvoiceSettlement')>()),
  useInvoiceSettlement: () => ({ data: currentSettlement, isLoading: false }),
}))
vi.mock('@/api/register-payments', () => ({ useRegisterPayments: () => ({ data: undefined }) }))
vi.mock('@/api/useCustomerAdvances', () => ({
  useAdvanceCandidates: () => ({ data: undefined }),
  useOffsetCustomerAdvance: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => currentAccess }))
vi.mock('@/api/useCreditMovements', () => ({
  usePayoutCredit: () => ({ mutate: vi.fn(), isPending: false }),
  useOffsetCredit: () => ({ mutate: vi.fn(), isPending: false }),
  useReverseCreditMovement: () => ({ mutate: vi.fn(), isPending: false }),
  useCreditOffsetCandidates: () => ({ data: [], isLoading: false, isError: false }),
  useCreditPayoutOptions: () => ({ data: undefined }),
}))
vi.mock('@/api/useTransferPayments', () => ({
  useRecordTransferPayment: () => ({ mutateAsync: recordMutate, isPending: false }),
  useReverseTransferPayment: () => ({ mutate: reverseMutate, isPending: false }),
  useReverseExternalSettlement: () => ({ mutate: reverseExternalMutate, isPending: false }),
}))

afterEach(() => {
  currentAccess = accessForRole('OWNER')
  bankEnabled = true
  cleanup()
  vi.clearAllMocks()
})

const withPayments = (bankPayments: BankPaymentHistoryItem[], outstanding?: string): SettlementResponse => ({
  invoiceId: 'inv-1', invoiceStatus: 'PAID', payment: null, bankPayments, outstanding,
})

const card = (settlement: SettlementResponse | undefined, invoiceStatus = 'PAID', mainId?: string) => {
  currentSettlement = settlement
  return renderInvoicePayments({ status: invoiceStatus, mainId })
}

const manual = (over: Partial<BankPaymentHistoryItem> = {}): BankPaymentHistoryItem => ({
  id: 'm1', method: 'BANK_TRANSFER', status: 'SETTLED', amount: '60.00', currency: 'EUR',
  bookingDate: '2026-12-14', reference: 'Überweisung 12/2026', manual: true, reversalReason: null, ...over,
})

describe('InvoicePaymentCard (AUT-2633)', () => {
  it('lists date, amount, source and internal reference per payment and marks only the reversed one', () => {
    card(withPayments([
      { id: 'p1', method: 'BANK_TRANSFER', status: 'SETTLED', amount: '40.00', currency: 'EUR', bookingDate: '2026-12-01', reference: 'BNK-REF-1' },
      { id: 'p2', method: 'BANK_TRANSFER', status: 'REVERSED', amount: '80.00', currency: 'EUR', bookingDate: '2026-12-02', reference: 'BNK-REF-2' },
    ]))
    expect(screen.getByText(deFinance.settlement.payments.title)).toBeInTheDocument()
    const rows = screen.getAllByTestId('invoice-payment-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('BNK-REF-1')).toBeInTheDocument()
    expect(within(rows[0]).getByText(deFinance.settlement.payments.sourceBank)).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent('01.12.2026')
    expect(within(rows[0]).queryByText(deFinance.settlement.payments.reversed)).not.toBeInTheDocument()
    expect(within(rows[0]).getByText(/40,00/)).toBeInTheDocument()
    expect(within(rows[1]).getByText(deFinance.settlement.payments.reversed)).toBeInTheDocument()
    expect(screen.queryByTestId('reverse-transfer')).not.toBeInTheDocument()
  })

  it('shows a reversed cash payment with its method as Storno (AUT-2542)', () => {
    card(withPayments([
      { id: 'p3', method: 'CASH', status: 'REVERSED', amount: '120.00', currency: 'EUR', bookingDate: null, reference: null },
    ]))
    const [row] = screen.getAllByTestId('invoice-payment-row')
    expect(within(row).getByText(deFinance.settlement.methodCash)).toBeInTheDocument()
    expect(within(row).getByText(deFinance.settlement.payments.reversed)).toBeInTheDocument()
  })

  it('renders no card without settlement data (no read right)', () => {
    const { container } = card(undefined)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders no card without payments on a paid invoice', () => {
    const { container } = card(withPayments([]))
    expect(container).toBeEmptyDOMElement()
  })
})

describe('the card beside the main button of the page', () => {
  it('leaves out the step of the main button and disappears when nothing else is left', () => {
    bankEnabled = false
    // Without a known open amount nothing can be written off (AUT-4237), so the transfer is the only step.
    const { container } = card({ ...withPayments([]), rksvMode: 'OFF' }, 'ISSUED', ENTITY_ACTION_IDS.invoiceRecordTransfer)
    expect(container).toBeEmptyDOMElement()
  })

  it('keeps the way to the bank reconciliation', () => {
    card({ ...withPayments([], '80.00'), rksvMode: 'OFF' }, 'ISSUED', ENTITY_ACTION_IDS.invoiceRecordTransfer)
    expect(screen.getByRole('link', { name: deFinance.settlement.fiscalOffNext })).toHaveAttribute(
      'href',
      '/finance/bank-reconciliation?q=80%2C00',
    )
  })

  it('shows the reference of a transfer next to the one who recorded it', () => {
    card({
      ...withPayments([manual()]),
      payment: { id: 'm1', idempotencyKey: 'k', status: 'SETTLED', method: 'BANK_TRANSFER', amount: '60.00', currency: 'EUR', externalReceiptNumber: null, externalReceiptDate: null, recordedByName: 'Anna Berger', fiscalReceipts: [] },
    })
    expect(screen.getByTestId('settlement-payment-details')).toHaveTextContent('Überweisung 12/2026 · erfasst von Anna Berger')
  })
})

describe('trade-in part payment in the payments card (AUT-3583)', () => {
  it('lists the trade-in with its amount and no reversal, next to the open rest', () => {
    card(
      withPayments([manual({ id: 't1', method: 'TRADE_IN_OFFSET', amount: '7500.00', manual: false, reference: null })], '12500.00'),
      'FINALIZED',
    )
    const [row] = screen.getAllByTestId('invoice-payment-row')
    expect(within(row).getByText(deFinance.settlement.payments.sourceTradeIn)).toBeInTheDocument()
    expect(within(row).getByText(/7\.500,00/)).toBeInTheDocument()
    expect(screen.queryByTestId('reverse-transfer')).not.toBeInTheDocument()
  })

  it('AUT-4418: shows a returned trade-in as reversed, without a reason text', () => {
    card(withPayments([manual({ id: 't1', method: 'TRADE_IN_OFFSET', status: 'REVERSED', manual: false, reference: null, reversalReason: null })]))
    const [row] = screen.getAllByTestId('invoice-payment-row')
    expect(within(row).getByText(deFinance.settlement.payments.reversed)).toBeInTheDocument()
    expect(row).not.toHaveTextContent(deFinance.settlement.payments.reversalReason.replace('{{reason}}', '').trim())
  })
})

describe('reservation deposit in the payments card (AUT-4444)', () => {
  it('names the credited deposit as its source', () => {
    card(withPayments([manual({ id: 'd1', amount: '300.00', deposit: true, manual: false, reference: null })], '6700.00'), 'FINALIZED')
    const [row] = screen.getAllByTestId('invoice-payment-row')
    expect(within(row).getByText(deFinance.settlement.payments.sourceDeposit)).toBeInTheDocument()
    expect(within(row).getByText(/300,00/)).toBeInTheDocument()
  })
})

describe('manual transfer in the payments card (AUT-2640)', () => {
  // The cash form beside it has an amount too.
  const transferAmount = () => within(screen.getByRole('dialog')).getByLabelText(deFinance.settlement.transfer.amount)

  it('shows the source "Überweisung (manuell)" and the reversal reason of a reversed transfer', () => {
    card(withPayments([manual({ status: 'REVERSED', reversalReason: 'Falscher Betrag' })]), 'PAID')
    const [row] = screen.getAllByTestId('invoice-payment-row')
    expect(within(row).getByText(deFinance.settlement.payments.sourceTransfer)).toBeInTheDocument()
    expect(within(row).getByText('Grund: Falscher Betrag')).toBeInTheDocument()
    expect(within(row).queryByTestId('reverse-transfer')).not.toBeInTheDocument()
  })

  it('offers the action on an open invoice even before any payment exists, records with a valid form and says why it is disabled', () => {
    card(withPayments([], '100.00'), 'ISSUED')
    fireEvent.click(screen.getByRole('button', { name: deFinance.settlement.transfer.record }))
    const submit = screen.getByRole('button', { name: deFinance.settlement.transfer.submit })
    expect(submit).toBeDisabled()
    expect(transferAmount()).toHaveValue('100,00')

    fireEvent.change(transferAmount(), { target: { value: '60,00' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.settlement.transfer.disabled.reference)
    fireEvent.change(screen.getByLabelText(deFinance.settlement.transfer.reference), { target: { value: 'Überweisung' } })
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()

    fireEvent.click(submit)
    expect(recordMutate).toHaveBeenCalledWith({ bookingDate: todayInputValue(), amount: '60.00', reference: 'Überweisung' })
  })

  it('blocks an amount above the open rest', () => {
    card(withPayments([], '50.00'), 'ISSUED')
    fireEvent.click(screen.getByRole('button', { name: deFinance.settlement.transfer.record }))
    fireEvent.change(transferAmount(), { target: { value: '50,01' } })
    fireEvent.change(screen.getByLabelText(deFinance.settlement.transfer.reference), { target: { value: 'x' } })
    expect(screen.getByRole('button', { name: deFinance.settlement.transfer.submit })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.settlement.transfer.disabled.amountTooHigh)
    fireEvent.change(transferAmount(), { target: { value: '50,0,0' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.settlement.transfer.disabled.amountFormat)
  })

  it('reverses a booked manual transfer only with a reason', () => {
    card(withPayments([manual()], '40.00'), 'ISSUED')
    fireEvent.click(screen.getByTestId('reverse-transfer'))
    const submit = screen.getByRole('button', { name: deFinance.settlement.transfer.reverseSubmit })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deFinance.settlement.transfer.reason), { target: { value: '   ' } })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deFinance.settlement.transfer.reason), { target: { value: ' Falscher Betrag ' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    expect(reverseMutate).toHaveBeenCalledWith({ paymentId: 'm1', reason: 'Falscher Betrag' }, expect.anything())
  })

  it('AUT-4612: books the reversal on the entered day and names that the payment stays', () => {
    card(withPayments([manual({ bookingDate: '2026-01-28' })], '40.00'), 'ISSUED')
    fireEvent.click(screen.getByTestId('reverse-transfer'))
    fireEvent.change(screen.getByLabelText(deFinance.settlement.transfer.reason), { target: { value: 'Falsch' } })
    fireEvent.change(screen.getByLabelText(deFinance.settlement.reversalDate.label), { target: { value: '06.02.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.settlement.transfer.reverseSubmit }))
    expect(screen.getByRole('button', { name: deFinance.settlement.reversalDate.hintLabel })).toBeInTheDocument()
    expect(reverseMutate).toHaveBeenCalledWith(
      { paymentId: 'm1', reason: 'Falsch', reversalDate: '2026-02-06' },
      expect.anything(),
    )
  })

  it('hides the action and the reverse button for a role without bank access', () => {
    currentAccess = accessForRole('SALES')
    card(withPayments([manual()], '40.00'), 'ISSUED')
    expect(screen.queryByRole('button', { name: deFinance.settlement.transfer.record })).not.toBeInTheDocument()
    expect(screen.queryByTestId('reverse-transfer')).not.toBeInTheDocument()
  })

  it('shows no action on a paid invoice', () => {
    card(withPayments([manual()], '0.00'), 'PAID')
    expect(screen.queryByRole('button', { name: deFinance.settlement.transfer.record })).not.toBeInTheDocument()
  })
})

describe('customer credit actions in the payments card (AUT-2945)', () => {
  const withCredit = (invoiceCredit: string, bankPayments: BankPaymentHistoryItem[] = []): SettlementResponse => ({
    invoiceId: 'inv-1', invoiceStatus: 'PAID', payment: null, bankPayments, outstanding: '0.00', invoiceCredit,
  })

  it('offers payout and offset on a paid invoice with credit, even without any payment row', () => {
    card(withCredit('140.00'))
    expect(screen.getByRole('button', { name: deFinance.settlement.credit.payoutAction })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.settlement.credit.offsetAction })).toBeInTheDocument()
    expect(screen.getByText(deFinance.settlement.credit.fromInvoice)).toBeInTheDocument()
    expect(screen.getByTestId('invoice-payment-credit')).toHaveTextContent('140,00')
  })

  it('shows nothing without credit, and the credit without its actions to a member who may not record', () => {
    const { container } = card(withCredit('0.00'))
    expect(container).toBeEmptyDOMElement()
    cleanup()
    currentAccess = accessForRole('TECH')
    card(withCredit('140.00'))
    expect(screen.getByTestId('invoice-payment-credit')).toHaveTextContent('140,00')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('labels payout and offset rows and offers the reversal on them', () => {
    card(withCredit('0.00', [
      manual({ id: 'c1', method: 'CREDIT_REFUND', amount: '-40.00', reference: 'Rueckzahlung' }),
      manual({ id: 'c2', method: 'CREDIT_OFFSET', amount: '-10.00', reference: 'RE-2026-0100' }),
    ]))
    const [payout, offset] = screen.getAllByTestId('invoice-payment-row')
    const notRecorded = `${deFinance.settlement.credit.sourcePayout} (${deFinance.settlement.credit.wayNotRecorded})`
    expect(within(payout).getByText(notRecorded)).toBeInTheDocument()
    expect(within(offset).getByText(deFinance.settlement.credit.sourceOffset)).toBeInTheDocument()
    fireEvent.click(within(payout).getByTestId('reverse-transfer'))
    expect(screen.getByText(deFinance.settlement.credit.reverseTitle)).toBeInTheDocument()
  })

  it('shows how a payout was paid and offers no reversal for a register payout (AUT-4490)', () => {
    card(withCredit('0.00', [
      manual({ id: 'c3', method: 'CREDIT_REFUND', amount: '-30.00', reference: 'K-1', payoutWay: 'CASH', viaRegister: true }),
    ]))
    const [row] = screen.getAllByTestId('invoice-payment-row')
    const label = `${deFinance.settlement.credit.sourcePayout} (${deFinance.settlement.credit.ways.CASH})`
    expect(within(row).getByText(label)).toBeInTheDocument()
    expect(within(row).queryByTestId('reverse-transfer')).not.toBeInTheDocument()
  })
})

describe('link from a payment to its bank transaction (AUT-2931)', () => {
  const linked = (status: string): BankPaymentHistoryItem => ({
    id: 'p1', method: 'BANK_TRANSFER', status: 'SETTLED', amount: '40.00', currency: 'EUR', bookingDate: null,
    reference: 'A02', bankTransactionId: 't1', bankTransactionStatus: status,
  })
  const renderLinked = (status: string) => card(withPayments([linked(status)]))
  const name = deFinance.settlement.payments.sourceBank

  it('opens the transaction on its tab', () => {
    renderLinked('MATCHED')
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(
      '/finance/bank-reconciliation?status=MATCHED&tx=t1',
    )
  })

  it('stays plain text without bank access or with the module off', () => {
    currentAccess = accessForRole('SALES')
    renderLinked('MATCHED')
    expect(screen.getByText(name)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    cleanup()
    currentAccess = accessForRole('OWNER')
    bankEnabled = false
    renderLinked('MATCHED')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('Storno of external cash and card payments (AUT-3319)', () => {
  const cash = (over: Partial<BankPaymentHistoryItem> = {}): BankPaymentHistoryItem =>
    manual({ id: 'c1', method: 'CASH', status: 'SETTLED_EXTERNAL', manual: false, reference: 'KB-1', ...over })

  it('reverses with the trimmed reason and shows the cash register hint', () => {
    currentAccess = accessForRole('ADMIN')
    card(withPayments([cash()]))
    fireEvent.click(screen.getByTestId('reverse-settlement'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText(deFinance.settlement.externalReversal.hintLabel)).toBeInTheDocument()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' Falsche Rechnung ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.settlement.transfer.reverseSubmit }))
    expect(reverseExternalMutate).toHaveBeenCalledWith({ paymentId: 'c1', reason: 'Falsche Rechnung' }, expect.anything())
  })

  const paletteIds = () =>
    renderHook(() => useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })).result.current.map((action) => action.id)
  const split = () => [cash({ amount: '200.00', reference: 'K-1' }), cash({ id: 'c2', method: 'CARD', amount: '1000.00', reference: 'K-2' })]

  it('offers the Storno in Strg+K for a single external payment', () => {
    currentAccess = accessForRole('ADMIN')
    card(withPayments([cash()]))
    expect(paletteIds()).toContain(ENTITY_ACTION_IDS.invoiceReverseSettlement)
  })

  it('leaves Strg+K out with two external payments; the row names and reverses the chosen one', () => {
    currentAccess = accessForRole('ADMIN')
    card(withPayments(split()))
    expect(paletteIds()).not.toContain(ENTITY_ACTION_IDS.invoiceReverseSettlement)
    fireEvent.click(screen.getAllByTestId('reverse-settlement')[1])
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(/K-2 · .*1\.000,00.* · Karte/)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Falsche Karte' } })
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.settlement.transfer.reverseSubmit }))
    expect(reverseExternalMutate).toHaveBeenCalledWith({ paymentId: 'c2', reason: 'Falsche Karte' }, expect.anything())
  })

  it('offers no Storno without the cash right', () => {
    currentAccess = accessForRole('ACCOUNTING')
    card(withPayments([cash()]))
    expect(screen.queryByTestId('reverse-settlement')).not.toBeInTheDocument()
  })

  it('offers a sales member with the payment right no Storno', () => {
    currentAccess = accessForRole('SALES')
    currentAccess = { ...currentAccess, permissions: new Set([...currentAccess.permissions, 'invoice.settlement.record' as const]) }
    card(withPayments([cash()]))
    expect(screen.queryByTestId('reverse-settlement')).not.toBeInTheDocument()
  })

  it('keeps reason and person on the reversed row', () => {
    card(withPayments([cash({ status: 'REVERSED', reversalReason: 'Falsche Rechnung', reversedByName: 'Anna Admin' })]))
    expect(screen.getByText('Grund: Falsche Rechnung · Storniert von Anna Admin')).toBeInTheDocument()
    expect(screen.queryByTestId('reverse-settlement')).not.toBeInTheDocument()
  })
})
