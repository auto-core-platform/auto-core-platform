import type { FiscalisationBlocker } from '@/api/useInvoiceSettlement'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { todayInputValue } from '@/lib/date-utils'
import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { useInvoiceSettlement } from '@/api/useInvoiceSettlement'
import { renderInvoicePayments } from '@/test/invoice-payments-on-page'
import type { SettlementPaymentSummary } from '@/api/useInvoiceSettlement'
import deFinance from '../../../../../locales/de/finance.json'

const recordMutate = vi.hoisted(() => vi.fn())

vi.mock('@/api/useInvoiceSettlement', () => ({
  SettlementMutationError: class extends Error {},
  settlementSuccessToastMessageKey: () => undefined,
  useCancelFiscalReceipt: () => ({ mutate: vi.fn(), isPending: false }),
  useInvoiceSettlement: vi.fn(),
  useRecordSettlement: () => ({ mutate: recordMutate, isPending: false }),
  useReconcileSettlement: () => ({ mutate: vi.fn(), isPending: false }),
}))

vi.mock('@/api/register-payments', () => ({ useRegisterPayments: () => ({ data: undefined }) }))

vi.mock('@/api/useCustomerAdvances', () => ({
  useAdvanceCandidates: () => ({ data: undefined }),
  useOffsetCustomerAdvance: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

let currentAccess: Access = accessForRole('OWNER')
vi.mock('@/access/use-access', () => ({ useAccess: () => currentAccess }))

let bankEnabled = true
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { bankReconciliationEnabled: bankEnabled } }),
}))

afterEach(() => {
  bankEnabled = true
  cleanup()
  vi.clearAllMocks()
})

function show(status: string, access: Access, mainId?: string) {
  currentAccess = access
  return renderInvoicePayments({ status, mainId })
}

/** The settlement as the server sends it; the page shows its payment card or the reason why there is none. */
function showSettlement(data: object, status = 'ISSUED') {
  vi.mocked(useInvoiceSettlement).mockReturnValue({ data, isLoading: false } as unknown as ReturnType<typeof useInvoiceSettlement>)
  return show(status, accessForRole('OWNER'))
}

describe('fiscal settlement disabled (AUT-844)', () => {
  it('offers settlement managers the bank reconciliation instead of a cash form', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    show('ISSUED', accessForRole('OWNER'))

    expect(screen.getByRole('link', { name: deFinance.settlement.fiscalOffNext })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.recordSettlement })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/fiskalisier/i)
  })

  it('AUT-2548: shows no settings link to ADMIN, only the one bank link', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    show('ISSUED', accessForRole('ADMIN'))

    expect(screen.getAllByRole('link')).toEqual([screen.getByRole('link', { name: deFinance.settlement.fiscalOffNext })])
    expect(screen.queryByRole('link', { name: /fiskalisier/i })).not.toBeInTheDocument()
  })

  it('AUT-2548: shows the single bank link without member.update', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    const base = accessForRole('ADMIN')
    const permissions = new Set(base.permissions)
    permissions.delete('member.update')

    show('ISSUED', { ...base, permissions })

    expect(screen.getAllByRole('link')).toEqual([screen.getByRole('link', { name: deFinance.settlement.fiscalOffNext })])
    expect(screen.queryByRole('link', { name: /fiskalisier/i })).not.toBeInTheDocument()
  })

  it('says where the money is booked when the member has no way to do it', () => {
    bankEnabled = false
    const base = accessForRole('ADMIN')
    const permissions = new Set(base.permissions)
    permissions.delete('invoice.transfer.record')
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null, outstanding: '80.00' },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    show('ISSUED', { ...base, permissions })

    expect(screen.getByText(deFinance.settlement.fiscalOff)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('renders nothing for roles that cannot issue invoices while fiscal settlement is off', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = show('ISSUED', accessForRole('TECH'))

    expect(container).toBeEmptyDOMElement()
  })

  it('keeps the cash form hidden while fiscal settlement is off', () => {
    showSettlement({ rksvMode: 'OFF', payment: null, outstanding: '100.00' })

    expect(screen.queryByLabelText(deFinance.settlement.transfer.amount)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.recordSettlement })).not.toBeInTheDocument()
  })
})

describe('ACCOUNTING without settlement record permission (AUT-1352, AUT-2633)', () => {
  const mockSettlement = (outstanding: string) =>
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null, outstanding },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
  const renderFor = (role: Parameters<typeof accessForRole>[0], status: string) =>
    show(status, accessForRole(role))

  it('shows one bank reconciliation link on an open issued invoice, no cash form', () => {
    mockSettlement('80.00')
    renderFor('ACCOUNTING', 'ISSUED')

    const link = screen.getByRole('link', { name: deFinance.settlement.fiscalOffNext })
    // AUT-2931: the outstanding amount travels along as the bank search.
    expect(link.getAttribute('href')).toBe('/finance/bank-reconciliation?q=80%2C00')
    expect(screen.queryByRole('button', { name: deFinance.actions.recordSettlement })).not.toBeInTheDocument()
  })

  it('shows no link when bank reconciliation is disabled for the tenant', () => {
    bankEnabled = false
    mockSettlement('80.00')
    const { container } = renderFor('ACCOUNTING', 'ISSUED')
    expect(container.querySelector('a')).toBeNull()
  })
})

describe('fiscal-off notice follows invoice state and role (AUT-2633)', () => {
  const mockOff = (outstanding: string) =>
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null, outstanding },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
  const renderAdmin = (status: string) =>
    show(status, accessForRole('ADMIN'))

  const hiddenCases = [
    ...(['ADMIN', 'ACCOUNTING'] as const).flatMap((role) =>
      (['PAID', 'DRAFT', 'CANCELLED'] as const).map((status) => ({ role, status, outstanding: '0.00' })),
    ),
    // paid and fully credited: still ISSUED with nothing open
    ...(['ADMIN', 'ACCOUNTING'] as const).map((role) => ({ role, status: 'ISSUED', outstanding: '0.00' })),
  ]
  it.each(hiddenCases)('renders nothing for $role on a $status invoice with $outstanding open', ({ role, status, outstanding }) => {
    mockOff(outstanding)
    const { container } = show(status, accessForRole(role))
    expect(container).toBeEmptyDOMElement()
  })

  it('links to the bank reconciliation with the open amount on an open invoice', () => {
    mockOff('80.00')
    renderAdmin('ISSUED')
    expect(screen.getByRole('link', { name: deFinance.settlement.fiscalOffNext }).getAttribute('href')).toBe(
      '/finance/bank-reconciliation?q=80%2C00',
    )
  })
})

describe('SALES may issue but not collect (AUT-1602)', () => {
  it('shows the cashier/admin hint without any link (no bank access)', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    show('ISSUED', accessForRole('SALES'))

    expect(screen.getByText(deFinance.settlement.adminOnly)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each(['ISSUED', 'FINALIZED'])('shows the cashier/admin hint and no record button on a %s invoice', (status) => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    show(status, accessForRole('SALES'))

    expect(screen.getByText(deFinance.settlement.adminOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows no hint on a paid invoice', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = show('PAID', accessForRole('SALES'))

    expect(container).toBeEmptyDOMElement()
  })
})

describe('role without invoice permissions (AUT-852)', () => {
  it('renders no settlement block and no empty card while settlement data is still loading', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = show('PAID', accessForRole('SALES'))

    expect(container).toBeEmptyDOMElement()
  })
})

describe('outstanding amount after a finalized credit note (AUT-1036, AUT-1069)', () => {
  const amountInput = () => screen.queryByLabelText(deFinance.settlement.transfer.amount)

  it('fills in the open amount and explains nothing', () => {
    showSettlement({ rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null, outstanding: '96.00' })

    expect(amountInput()).toHaveValue('96,00')
    expect(screen.queryByText(/für die Werkstattrechnung/)).not.toBeInTheDocument()
  })

  it('shows no form and no amount when nothing is outstanding', () => {
    showSettlement({ rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null, outstanding: '0.00' })

    expect(amountInput()).not.toBeInTheDocument()
    expect(screen.queryByText(/Offen|€/)).not.toBeInTheDocument()
  })

  it.each([
    ['0.00', false],
    ['100.00', true],
  ])('with outstanding %s the settle action is offered: %s', (outstanding, offered) => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null, outstanding },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    show('ISSUED', accessForRole('OWNER'))

    const record = screen.queryByRole('button', { name: deFinance.actions.recordSettlement })
    expect(record !== null).toBe(offered)
  })
})

const fullEurPayment: SettlementPaymentSummary = {
  id: 'pay-1',
  idempotencyKey: 'idem-1',
  status: 'SETTLED',
  method: 'CASH',
  amount: '96.00',
  currency: 'EUR',
  externalReceiptNumber: '42',
  externalReceiptDate: '2026-09-21',
  fiscalReceipts: [],
}

/** The payment as the history of the invoice lists it. */
const listed = ({ id, method, status, amount, currency }: SettlementPaymentSummary) => ({
  id, method, status, amount, currency, bookingDate: '2026-12-09', reference: null, manual: false, reversalReason: null,
})

describe('full EUR settlement card (AUT-1091)', () => {
  it('WHEN the card shows a full EUR payment THEN its row names the amount once and no helper sentence repeats it', () => {
    showSettlement({ rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '0.00', payment: fullEurPayment, bankPayments: [listed(fullEurPayment)] }, 'PAID')

    expect(screen.getByText(deFinance.settlement.payments.title)).toBeInTheDocument()
    expect(screen.getAllByText(/96,00/)).toHaveLength(1)
    expect(screen.queryByText(/Volle EUR|EUR-Abrechnung/)).not.toBeInTheDocument()
  })

  it('WHEN a payment waits for its signature THEN its state, amount and the open receipt show', () => {
    const receipt = {
      id: 'rcpt-1', providerReceiptId: 'prov-1', receiptType: 'NORMAL', state: 'PENDING', receiptNumber: null, timeSignature: null,
      cashRegisterSerialNumber: null, qrCodeData: null, signed: null, hints: null, providerRequestId: null,
    }
    showSettlement({
      rksvMode: 'REQUIRED_ACP_RKSV',
      outstanding: '96.00',
      payment: { ...fullEurPayment, status: 'PENDING', externalReceiptNumber: null, externalReceiptDate: null, fiscalReceipts: [receipt] },
    })

    expect(screen.getByText(/^Zahlung /)).toBeInTheDocument()
    expect(screen.getByText(/96,00/)).toBeInTheDocument()
    expect(screen.getByText(deFinance.settlement.openReceiptHint)).toBeInTheDocument()
  })

  it('WHEN the receipt of an external Kasse is asked for THEN the hint stands behind the label of its number', () => {
    showSettlement({ rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null, outstanding: '96.00' })

    fireEvent.click(screen.getByRole('button', { name: deFinance.settlement.externalReversal.hintLabel }))
    expect(screen.getAllByText(deFinance.settlement.externalKasseHint).length).toBeGreaterThan(0)
  })
})

describe('settlement payment details (AUT-2381)', () => {
  const showPaid = (payment: SettlementPaymentSummary) =>
    showSettlement({ rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '0.00', payment, bankPayments: [listed(payment)] }, 'PAID')
  const row = () => screen.getByTestId('invoice-payment-row')

  it('WHEN a card payment is settled externally THEN method, receipt number, Austrian date and recorder show and the input hint is gone', () => {
    showPaid({ ...fullEurPayment, method: 'CARD', externalReceiptNumber: 'K-4711', externalReceiptDate: '2026-12-09', recordedByName: 'Anna Berger' })

    expect(within(row()).getByText(deFinance.settlement.methodCard)).toBeInTheDocument()
    expect(screen.getByTestId('settlement-payment-details')).toHaveTextContent('Kassenbeleg K-4711 vom 09.12.2026 · erfasst von Anna Berger')
    expect(screen.queryByRole('button', { name: deFinance.settlement.externalReversal.hintLabel })).not.toBeInTheDocument()
  })

  it('WHEN the payment has no receipt data or recorder THEN only the method shows', () => {
    showPaid({ ...fullEurPayment, externalReceiptNumber: null, externalReceiptDate: null })

    expect(within(row()).getByText(deFinance.settlement.methodCash)).toBeInTheDocument()
    expect(screen.queryByTestId('settlement-payment-details')).not.toBeInTheDocument()
  })
})

describe('AUT-2382: external Kasse receipt date defaults to today', () => {
  const renderOpenInvoice = () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null, outstanding: '80.00' },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    show('ISSUED', accessForRole('ADMIN'))
  }

  it('WHEN the cash form opens THEN the receipt date is today, not empty', () => {
    renderOpenInvoice()
    const [d, m, y] = (screen.getByLabelText(deFinance.settlement.receiptDate) as HTMLInputElement).value.split('.')
    expect(`${y}-${m}-${d}`).toBe(todayInputValue())
  })

  it('WHEN only the receipt number is typed and Enter pressed THEN cash is recorded with today as date', () => {
    renderOpenInvoice()
    const number = screen.getByLabelText(deFinance.settlement.externalReceiptNo)
    fireEvent.change(number, { target: { value: 'K-1' } })
    fireEvent.keyDown(number, { key: 'Enter' })
    expect(recordMutate).toHaveBeenCalledWith(
      { method: 'CASH', amount: '80.00', externalReceiptNumber: 'K-1', externalReceiptDate: todayInputValue() },
      expect.anything(),
    )
  })

  it('WHEN Enter is pressed without a receipt number THEN nothing is recorded', () => {
    renderOpenInvoice()
    fireEvent.keyDown(screen.getByLabelText(deFinance.settlement.externalReceiptNo), { key: 'Enter' })
    expect(recordMutate).not.toHaveBeenCalled()
  })

  it('AUT-3327: WHEN the number is only spaces and Enter pressed THEN the field is marked and focused', () => {
    renderOpenInvoice()
    const number = screen.getByLabelText(deFinance.settlement.externalReceiptNo)
    expect(screen.queryByTestId('field-error')).not.toBeInTheDocument()
    fireEvent.change(number, { target: { value: '   ' } })
    fireEvent.keyDown(number, { key: 'Enter' })

    expect(screen.getByTestId('field-error')).toHaveTextContent('Bitte die Belegnummer eingeben.')
    expect(number).toHaveAttribute('aria-invalid', 'true')
    expect(number).toHaveFocus()
    expect(recordMutate).not.toHaveBeenCalled()
  })

  it('AUT-3327: WHEN the receipt date is in the future THEN the date field says so and nothing is recorded', () => {
    renderOpenInvoice()
    const date = screen.getByLabelText(deFinance.settlement.receiptDate)
    fireEvent.change(date, { target: { value: `31.12.${new Date().getFullYear() + 1}` } })
    expect(screen.getByTestId('field-error')).toHaveTextContent('Das Belegdatum darf nicht in der Zukunft liegen.')

    const number = screen.getByLabelText(deFinance.settlement.externalReceiptNo)
    fireEvent.change(number, { target: { value: 'K-1' } })
    fireEvent.keyDown(number, { key: 'Enter' })

    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(date).toHaveFocus()
    expect(recordMutate).not.toHaveBeenCalled()
  })

  it('AUT-3327: WHEN the API asks back THEN the other invoice is linked and confirming sends confirmWarnings', async () => {
    renderOpenInvoice()
    const number = screen.getByLabelText(deFinance.settlement.externalReceiptNo)
    fireEvent.change(number, { target: { value: 'K-1' } })
    fireEvent.keyDown(number, { key: 'Enter' })
    const [input, options] = recordMutate.mock.calls[0]

    act(() =>
      options.onError({
        data: {
          code: 'PAYMENT_CONFIRMATION_REQUIRED',
          paymentWarnings: [
            { kind: 'RECEIPT_NUMBER_USED', invoiceId: 'inv-9', invoiceNumber: 'RE-2026-9' },
            { kind: 'BEFORE_INVOICE_DATE', invoiceDate: '2026-12-01' },
          ],
        },
      }),
    )

    expect(screen.getByRole('link', { name: 'RE-2026-9' })).toHaveAttribute('href', '/sales/invoices/inv-9')
    expect(screen.getByText(/vor dem Rechnungsdatum \(01\.12\.2026\)/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deFinance.settlement.check.confirm }))
    expect(recordMutate).toHaveBeenLastCalledWith({ ...input, confirmWarnings: true }, expect.anything())
  })
})

describe('SALES with the payment right (AUT-3326)', () => {
  const signedPart = {
    ...fullEurPayment,
    status: 'SETTLED',
    fiscalReceipts: [{ id: 'r-1', receiptType: 'NORMAL', state: 'SIGNED' }],
  }

  // AUT-3318: a part payment leaves the invoice open with a signed receipt on it.
  it.each([
    ['nothing collected yet', null],
    ['a signed part payment', signedPart],
  ])('with %s offers recording, but neither reconciling nor cancelling a receipt', (_case, payment) => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'REQUIRED_ACP_RKSV', outstanding: '120.00', payment },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    const base = accessForRole('SALES')
    const access = {
      ...base,
      permissions: new Set([...base.permissions, 'invoice.settlement.read', 'invoice.settlement.record'] as const),
    }

    show('ISSUED', access)

    expect(screen.getByRole('button', { name: deFinance.actions.recordSettlement })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.reconcile })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.settlement.cancelFiscalReceipt })).not.toBeInTheDocument()
    expect(screen.queryByText(deFinance.settlement.adminOnly)).not.toBeInTheDocument()
  })
})

describe('split payment (AUT-3318)', () => {
  const renderWith = (payment: SettlementPaymentSummary | null, outstanding: string, status = 'ISSUED') => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment, outstanding },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    show(status, accessForRole('OWNER'))
  }
  const amountInput = () => screen.getByLabelText(deFinance.settlement.transfer.amount) as HTMLInputElement
  const recordButton = () => screen.getByRole('button', { name: deFinance.actions.recordSettlement })

  it('WHEN a transfer paid part of the invoice THEN the cash form stays with the rest prefilled', () => {
    renderWith({ ...fullEurPayment, status: 'SETTLED', method: 'BANK_TRANSFER', amount: '500.00' }, '700.00')

    expect(amountInput().value).toBe('700,00')
    expect(amountInput()).toHaveAttribute('aria-required', 'true')
    expect(recordButton()).toBeEnabled()
  })

  it('WHEN a part amount is entered THEN exactly that amount is recorded', () => {
    renderWith(null, '700.00')
    fireEvent.change(amountInput(), { target: { value: '200' } })
    fireEvent.change(screen.getByLabelText(deFinance.settlement.externalReceiptNo), { target: { value: 'K-2' } })
    fireEvent.click(recordButton())

    expect(recordMutate).toHaveBeenCalledWith(
      { method: 'CASH', amount: '200.00', externalReceiptNumber: 'K-2', externalReceiptDate: todayInputValue() },
      expect.anything(),
    )
  })

  it.each([
    ['', 'amount'],
    ['0', 'amount'],
    ['1,2,3', 'amountFormat'],
    ['700,01', 'amountTooHigh'],
  ] as const)('WHEN the amount is "%s" THEN the button is disabled with the %s reason', (typed, blocker) => {
    renderWith(null, '700.00')
    fireEvent.change(amountInput(), { target: { value: typed } })
    fireEvent.keyDown(amountInput(), { key: 'Enter' })

    expect(recordButton()).toBeDisabled()
    expect(recordButton()).toHaveAccessibleDescription(deFinance.settlement.transfer.disabled[blocker])
    expect(recordMutate).not.toHaveBeenCalled()
  })

  it('WHEN a signing is still open THEN no further payment can be recorded', () => {
    renderWith({ ...fullEurPayment, status: 'PENDING' }, '700.00')
    expect(screen.queryByRole('button', { name: deFinance.actions.recordSettlement })).not.toBeInTheDocument()
    // The server refuses a transfer too (TRANSFER_PAYMENT_PENDING).
    expect(screen.queryByRole('button', { name: deFinance.settlement.transfer.record })).not.toBeInTheDocument()
  })

  const receipt = (receiptType: string, state: string) =>
    ({ id: `${receiptType}-${state}`, receiptType, state }) as SettlementPaymentSummary['fiscalReceipts'][number]

  it.each(['PENDING', 'UNKNOWN'])('WHEN a Storno is %s THEN no further payment is offered, only reconcile', (state) => {
    renderWith(
      { ...fullEurPayment, status: 'SETTLED', fiscalReceipts: [receipt('NORMAL', 'SIGNED'), receipt('CANCELLATION', state)] },
      '100.00',
    )

    expect(screen.queryByRole('button', { name: deFinance.actions.recordSettlement })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.actions.reconcile })).toBeInTheDocument()
  })

  it('WHEN a part payment is signed on an open invoice THEN its receipt can be cancelled', () => {
    renderWith({ ...fullEurPayment, status: 'SETTLED', fiscalReceipts: [receipt('NORMAL', 'SIGNED')] }, '100.00')

    expect(screen.getByRole('button', { name: deFinance.settlement.cancelFiscalReceipt })).toBeInTheDocument()
    expect(recordButton()).toBeInTheDocument()
  })
})

describe('ACP register cannot take the invoice (AUT-4344)', () => {
  const renderWith = (fiscalisationBlocker: FiscalisationBlocker | null) => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: {
        rksvMode: 'REQUIRED_ACP_RKSV',
        payment: null,
        outstanding: '119.00',
        fiscalisationBlocker,
      },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    show('ISSUED', accessForRole('OWNER'))
  }
  const recordButton = () => screen.queryByRole('button', { name: deFinance.actions.recordSettlement })

  it.each(['ACP_COUNTRY', 'ACP_VAT_RATE', 'ACP_REGISTER_NOT_READY', 'ACP_TEST_REGISTER'] as const)('%s: says so instead of showing the form', (blocker) => {
    renderWith(blocker)

    expect(screen.getByText(deFinance.settlement.blocked[blocker])).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(recordButton()).not.toBeInTheDocument()
  })

  it('shows the form when ACP can take the invoice', () => {
    renderWith(null)

    expect(screen.getByRole('textbox')).toBeInTheDocument()
    expect(recordButton()).toBeInTheDocument()
  })
})
