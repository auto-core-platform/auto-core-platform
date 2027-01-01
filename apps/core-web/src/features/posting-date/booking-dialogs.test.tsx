import type { ReactElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Invoice, PurchaseInvoicePayment } from '@/api/types'
import { fetchWithAuth } from '@/api/client'
import type { VehiclePayableDetail } from '@/api/vehicle-payables'
import { UndoBankTransactionDialog } from '@/components/finance/bank-reconciliation-parts'
import { CreateCreditNoteDialog } from '@/components/finance/create-credit-note-dialog-content'
import { OffsetCreditDialog, PayoutCreditDialog } from '@/components/finance/CreditMovementDialogs'
import { CustomerTransferDialog } from '@/components/finance/CustomerTransferDialog'
import { ExternalReceiptFields } from '@/components/finance/InvoiceSettlementActions'
import { RecordTransferDialog, ReverseTransferDialog } from '@/components/finance/TransferPaymentDialogs'
import { useExternalReceiptFields } from '@/components/finance/useExternalReceiptFields'
import { VehicleBankPaymentForm } from '@/pages/finance/vehicle-payables/VehiclePayableLoan'
import { VehiclePayablePaymentForm } from '@/pages/finance/vehicle-payables/VehiclePayablePaymentForm'
import { InventoryCountPostingDayField } from '@/pages/inventory-counts/InventoryCountPostingDayField'
import { CancelPaymentDialog } from '@/pages/purchase-bills/CancelPurchasePaymentDialog'
import { PurchaseBillPaymentDialog } from '@/pages/purchase-bills/PurchaseBillPaymentDialog'
import { DepositReceivedFields } from '@/pages/vehicle-stock/deposit-fields'
import { registerGermanUiForTests } from '@/test/german-ui'

registerGermanUiForTests()

vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchWithAuth: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'digest',
  useScopeContextReady: () => true,
}))

const NOW = new Date('2027-01-04T10:00:00.000Z')
const REASON = 'Dezember ist im Abschluss, Buchung ab 01.01.'
const COUNTS = 'Dezember ist im Abschluss, Buchung zählt noch zum Dezember.'

function ReceiptFields() {
  const receipt = useExternalReceiptFields(true)
  return <ExternalReceiptFields form={{ receipt, submit: vi.fn() }} invoiceId="inv-1" />
}

const payable = {
  id: 'vp-1',
  methods: ['BANK_TRANSFER'],
  seller_open_amount: '100.00',
  offset_invoices: [],
} as unknown as VehiclePayableDetail
const close = vi.fn()

/** Every field that books on a day, with the record whose company decides which days are closed. */
const fields: Array<[name: string, lockUrl: string, field: ReactElement]> = [
  ['transfer of a customer', '/api/finance/booking-lock?invoiceId=inv-1', <RecordTransferDialog invoiceId="inv-1" outstanding={10} open onOpenChange={close} />],
  ['reversal of a transfer', '/api/finance/booking-lock?invoiceId=inv-1', <ReverseTransferDialog invoiceId="inv-1" paymentId="p-1" onClose={close} />],
  ['one transfer for several invoices', '/api/finance/booking-lock?invoiceId=inv-1', <CustomerTransferDialog customer={{ id: 'c-1', name: 'Muster' }} onClose={close} />],
  ['payout of a credit', '/api/finance/booking-lock?invoiceId=inv-1', <PayoutCreditDialog invoiceId="inv-1" credit={10} open onOpenChange={close} />],
  ['offset of a credit', '/api/finance/booking-lock?invoiceId=inv-1', <OffsetCreditDialog invoiceId="inv-1" credit={10} open onOpenChange={close} />],
  ['receipt of an external register', '/api/finance/booking-lock?invoiceId=inv-1', <ReceiptFields />],
  [
    'credit note',
    '/api/finance/booking-lock?invoiceId=inv-1',
    <CreateCreditNoteDialog
      invoice={{ id: 'inv-1', invoice_number: 'RE-1', date: '2026-12-01', tax_mode: 'STANDARD', items: [] } as unknown as Invoice}
      open
      onOpenChange={close}
      onCreated={close}
    />,
  ],
  [
    'undone bank matching',
    '/api/finance/booking-lock?',
    <UndoBankTransactionDialog target={{ transactionId: 't-1', paymentDay: '2026-12-01' } as never} isUndoing={false} onConfirm={close} onOpenChange={close} />,
  ],
  ['payment of a supplier bill', '/api/purchase-invoices/posting-lock?billId=bill-1', <PurchaseBillPaymentDialog open onOpenChange={close} invoiceId="bill-1" openAmount={10} />],
  [
    'cancelled payment of a supplier bill',
    '/api/purchase-invoices/posting-lock?billId=bill-1',
    <CancelPaymentDialog invoiceId="bill-1" payment={{ id: 'p-1', amount: '10', paid_at: '2026-12-02' } as PurchaseInvoicePayment} onClose={close} />,
  ],
  ['payment to a vehicle seller', '/api/finance/booking-lock?vehiclePurchaseId=vp-1', <VehiclePayablePaymentForm payable={payable} onDone={close} />],
  [
    'payment to the bank of a bought vehicle',
    '/api/finance/booking-lock?vehiclePurchaseId=vp-1',
    <VehicleBankPaymentForm payableId="vp-1" loan={{ amount: '10', bank: 'Bank' } as never} onDone={close} />,
  ],
  [
    'deposit for a vehicle',
    '/api/finance/booking-lock?',
    <DepositReceivedFields
      draft={{ deposit: '10', method: 'BANK_TRANSFER', receivedOn: '', receiptNumber: '' } as never}
      onChange={close}
      acpRegister={false}
      storedMethod={null}
      receiptRequired={false}
    />,
  ],
]

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)))

function answerLock(lockDay: string) {
  vi.mocked(fetchWithAuth).mockImplementation((url) => {
    if (/booking-lock|posting-lock/.test(String(url))) {
      return json({ lockDay, lockedUntil: '2026-11-30', closingUntil: '2026-12-31' })
    }
    if (String(url).includes('payout-options')) return json({ register: 'NOT_AVAILABLE', registers: [], paidBy: [] })
    const invoices = [{ invoiceId: 'inv-1', invoiceNumber: 'RE-1', dueDate: '2026-12-01', outstanding: '10.00' }]
    return json(String(url).includes('offset-candidates') ? invoices : { items: invoices })
  })
}

function show(field: ReactElement) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{field}</QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('dialogs that book on a day in the month end (AUT-4901)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it.each(fields)('%s: names the closed month beside the field, for the company of its record', async (_name, lockUrl, field) => {
    answerLock('2026-12-31')
    show(field)

    expect(await screen.findByText(REASON)).toBeVisible()
    expect(vi.mocked(fetchWithAuth).mock.calls.map(([url]) => url)).toContain(lockUrl)
  })

  it('a refused day sends nothing, and accounting books the same day with the note', async () => {
    const book = async () => {
      show(<RecordTransferDialog invoiceId="inv-1" outstanding={10} open onOpenChange={close} />)
      const dialog = within(await screen.findByRole('dialog'))
      fireEvent.change(dialog.getByRole('textbox', { name: /^Referenz/ }), { target: { value: 'Ref' } })
      fireEvent.change(dialog.getByPlaceholderText('TT.MM.JJJJ'), { target: { value: '31.12.2026' } })
      return dialog
    }
    const posts = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')

    answerLock('2026-12-31')
    const sales = await book()
    expect(await sales.findByRole('alert')).toHaveTextContent(REASON)
    fireEvent.click(sales.getByRole('button', { name: 'Erfassen' }))
    expect(posts()).toHaveLength(0)
    cleanup()

    answerLock('2026-11-30')
    const accounting = await book()
    expect(await accounting.findByText(COUNTS)).toBeVisible()
    fireEvent.click(accounting.getByRole('button', { name: 'Erfassen' }))
    await vi.waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(String(posts()[0][1]?.body))).toMatchObject({ bookingDate: '2026-12-31' })
  })

  it.each([
    ['2026-12-31', false, '2026-12-31', REASON],
    ['2026-11-30', true, null, COUNTS],
  ])('stocktake: with the last closed day %s the count date can be chosen: %s', async (lockDay, bookable, lockedUntil, text) => {
    answerLock(lockDay)
    show(
      <InventoryCountPostingDayField
        preview={{ effectiveDate: '2026-12-31', countDateBookable: bookable, countDateLockedUntil: lockedUntil } as never}
        today="2027-01-04"
        value={bookable ? 'COUNT_DATE' : 'TODAY'}
        onChange={close}
        disabled={false}
      />,
    )

    expect(await screen.findByText(text)).toBeVisible()
    expect(screen.getByRole('radio', { name: /31\.12\.2026/ }).hasAttribute('disabled')).toBe(!bookable)
  })
})
