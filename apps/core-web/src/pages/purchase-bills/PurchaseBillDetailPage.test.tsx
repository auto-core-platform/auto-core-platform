import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toAccess, type Access } from '@/access/access'
import type { FixtureRole } from '@/access/role-permissions'
import * as purchaseInvoicesApi from '@/api/usePurchaseInvoices'
import * as holdApi from '@/api/purchase-invoice-hold'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { toast } from 'sonner'
import deFinance from '../../../../../locales/de/finance.json'
import PurchaseBillDetailPage from './PurchaseBillDetailPage'

vi.mock('@/features/purchase-bills/components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/purchase-invoice-hold')
// The payee block has its own tests (PurchaseBillPayee.test.tsx); here it would call the vendor API.
vi.mock('./PurchaseBillPayee', () => ({ PurchaseBillPayee: () => null }))
let role: FixtureRole = 'ADMIN'
/** Overrides the role: no legacy role posts without editing since AUT-3257, the permission alone still decides. */
let custom: Access | null = null
const POST_ONLY = () =>
  toAccess({ permissions: ['purchase.invoice.read', 'purchase.invoice.post'], uiProfile: 'STANDARD', permissionsVersion: 'post-only' })
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => custom ?? accessForRole(role) }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const postedBill = {
  id: 'pb-1',
  status: 'POSTED',
  vendor_invoice_number: 'ER-2026-17',
  vendor: { name: 'Teile GmbH' },
  total_amount: '324.00',
  paid_amount: '0.00',
  open_amount: '324.00',
  payments: [],
  invoice_date: '2026-10-01',
  due_date: '2026-10-31',
  lines: [
    { id: 'l1', description: 'Bremsbeläge vorne', quantity: '2', unit_price: '50.00', tax_rate: 20, line_total: '120.00' },
    { id: 'l2', description: 'Ölfilter', quantity: '2', unit_price: '85.00', tax_rate: 20, line_total: '204.00' },
  ],
}

function mockQuery(result: { data?: unknown; isLoading?: boolean; error?: unknown }) {
  vi.mocked(purchaseInvoicesApi.usePurchaseInvoice).mockReturnValue(
    result as unknown as ReturnType<typeof purchaseInvoicesApi.usePurchaseInvoice>,
  )
}

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/purchase-bills/pb-1']}>
        <LocationProbe />
        <Routes>
          <Route path="/purchase-bills/:id" element={<PurchaseBillDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const payMutate = vi.fn()
const cancelMutate = vi.fn()
const cancelBillMutate = vi.fn()
const copyMutate = vi.fn()
const counterEntryMutate = vi.fn()
const holdMutate = vi.fn()
const releaseMutate = vi.fn()
const CANCEL = deFinance.purchaseBills.cancel
const activePayment = {
  id: 'pay-1', paid_at: '2026-12-01T00:00:00.000Z', amount: '100.00', discount_amount: '0.00', note: null,
  recorded_by_user: null, cancelled_at: null, cancelled_by_user: null, cancel_reason: null,
}

describe('PurchaseBillDetailPage (AUT-659)', () => {
  beforeEach(() => {
    vi.mocked(holdApi.useSetPurchaseInvoiceHold).mockReturnValue(
      { mutate: holdMutate, isPending: false, isError: false } as unknown as ReturnType<typeof holdApi.useSetPurchaseInvoiceHold>,
    )
    vi.mocked(holdApi.useReleasePurchaseInvoiceHold).mockReturnValue(
      { mutate: releaseMutate, isPending: false, isError: false } as unknown as ReturnType<typeof holdApi.useReleasePurchaseInvoiceHold>,
    )
    vi.mocked(purchaseInvoicesApi.usePostPurchaseInvoice).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.usePostPurchaseInvoice>,
    )
    vi.mocked(purchaseInvoicesApi.usePayPurchaseInvoice).mockReturnValue(
      { mutateAsync: payMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.usePayPurchaseInvoice>,
    )
    vi.mocked(purchaseInvoicesApi.useReturnPurchaseInvoice).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useReturnPurchaseInvoice>,
    )
    vi.mocked(purchaseInvoicesApi.useCancelPurchaseInvoicePayment).mockReturnValue(
      { mutateAsync: cancelMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCancelPurchaseInvoicePayment>,
    )
    vi.mocked(purchaseInvoicesApi.useCancelPurchaseInvoice).mockReturnValue(
      { mutateAsync: cancelBillMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCancelPurchaseInvoice>,
    )
    vi.mocked(purchaseInvoicesApi.useCreatePurchaseInvoiceCounterEntry).mockReturnValue(
      { mutateAsync: counterEntryMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCreatePurchaseInvoiceCounterEntry>,
    )
    vi.mocked(purchaseInvoicesApi.useCopyPurchaseInvoiceAsDraft).mockReturnValue(
      { mutateAsync: copyMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCopyPurchaseInvoiceAsDraft>,
    )
  })
  afterEach(() => {
    role = 'ADMIN'
    custom = null
    cleanup()
    vi.clearAllMocks()
  })

  // Regression: the loading state was a bare text block instead of a skeleton.
  it('WHEN the purchase bill is loading THEN a Skeleton is shown instead of the loading text', async () => {
    mockQuery({ data: undefined, isLoading: true })
    const { container } = renderPage()

    expect(await screen.findByRole('status')).toHaveTextContent(deFinance.purchaseBills.detail.loading)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  // Regression: the load failure was a bare text line, not the shared Empty.
  it('WHEN the purchase bill cannot be loaded THEN the shared Empty is shown with the German text', () => {
    mockQuery({ data: undefined, isLoading: false, error: new Error('boom') })
    const { container } = renderPage()

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(deFinance.purchaseBills.detail.loadFailed)
  })

  // Regression: the line items were a hand-built raw <table>.
  it('WHEN the purchase bill renders THEN no raw table remains and all lines are still shown', () => {
    mockQuery({ data: postedBill, isLoading: false, error: null })
    const { container } = renderPage()

    const region = screen.getByRole('region', { name: 'Scrollbare Tabelle' })
    expect(container.querySelectorAll('table')).toHaveLength(1)
    expect(region.contains(container.querySelector('table'))).toBe(true)
    const table = within(region)
    expect(table.getByText('Bremsbeläge vorne')).toBeInTheDocument()
    expect(table.getByText('Ölfilter')).toBeInTheDocument()
    expect(table.getByText(/204,00/)).toBeInTheDocument()
  })

  // AUT-1532
  it('WHEN a posted bill is shown THEN lines show VAT rate, net and gross with labelled columns', () => {
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    const table = within(screen.getByRole('region', { name: 'Scrollbare Tabelle' }))
    for (const name of [deFinance.columns.taxPercent, deFinance.columns.netColumn, deFinance.columns.grossColumn]) {
      expect(table.getByRole('columnheader', { name })).toBeInTheDocument()
    }
    const row = table.getByText('Ölfilter').closest('tr') as HTMLElement
    const headers = table.getAllByRole('columnheader')
    const vatIndex = headers.findIndex((header) => header.textContent === deFinance.columns.taxPercent)
    expect(vatIndex).toBeGreaterThanOrEqual(0)
    expect(within(row).getAllByRole('cell')[vatIndex]).toHaveTextContent(/^20$/)
    expect(row).toHaveTextContent(/170,00/)
    expect(row).toHaveTextContent(/204,00/)
  })

  it('WHEN a posted bill is shown THEN the totals block shows net, VAT per rate and gross', () => {
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    const totals = within(screen.getByLabelText(deFinance.purchaseBills.detail.totals.title))
    expect(totals.getByText(deFinance.purchaseBills.detail.totals.net).nextSibling).toHaveTextContent(/270,00/)
    expect(totals.getByText(deFinance.purchaseBills.detail.totals.tax).nextSibling).toHaveTextContent(/54,00/)
    expect(totals.getByText(deFinance.purchaseBills.detail.totals.gross).nextSibling).toHaveTextContent(/324,00/)
    expect(totals.getByText(/USt 20 % auf/)).toBeInTheDocument()
  })

  // AUT-1530: overdue hint in the detail summary, never for paid bills.
  it('WHEN a posted bill is past due THEN the summary shows the overdue badge, a paid bill shows none', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T11:00:00Z') })
    try {
      mockQuery({ data: { ...postedBill, due_date: '2026-12-01' }, isLoading: false, error: null })
      renderPage()
      expect(screen.getByTestId('purchase-bill-due-badge')).toHaveTextContent('Überfällig (5 Tage)')
      cleanup()

      mockQuery({ data: { ...postedBill, status: 'PAID', due_date: '2026-12-01', paid_amount: '270.00', open_amount: '0.00' }, isLoading: false, error: null })
      renderPage()
      expect(screen.queryByTestId('purchase-bill-due-badge')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('WHEN the bill has an internal number THEN it is the heading and the vendor number stays visible', () => {
    mockQuery({ data: { ...postedBill, invoice_number: 'ER-2026-0042' }, isLoading: false, error: null })
    renderPage()

    expect(screen.getByRole('heading', { name: 'ER-2026-0042' })).toBeInTheDocument()
    expect(screen.getByText(/ER-2026-17/)).toBeInTheDocument()
  })

  // AUT-1533: linked records are links.
  it('WHEN a line has a purchase order THEN vendor and order number are links, free lines show no link', () => {
    mockQuery({
      data: {
        ...postedBill,
        vendor_id: 'v-1',
        vendor: { id: 'v-1', name: 'Teile GmbH' },
        lines: [
          {
            ...postedBill.lines[0],
            purchase_order_item: { id: 'poi-1', purchase_order_id: 'po-9', purchase_order: { id: 'po-9', order_number: 'PO-2026-0004' } },
          },
          postedBill.lines[1],
        ],
      },
      isLoading: false,
      error: null,
    })
    renderPage()

    expect(screen.getByRole('link', { name: 'Teile GmbH' })).toHaveAttribute('href', '/vendors/v-1')
    expect(screen.getByRole('link', { name: 'PO-2026-0004' })).toHaveAttribute('href', '/purchase-orders/po-9')
    expect(within(screen.getByRole('region', { name: 'Scrollbare Tabelle' })).getAllByRole('link')).toHaveLength(1)
  })

  // AUT-1526: "Als bezahlt markieren" opens a dialog instead of paying on click.
  it('WHEN a partial amount is saved THEN the payment is sent with date and amount', async () => {
    payMutate.mockResolvedValue({ id: 'pb-1' })
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.markAsPaid }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(deFinance.purchaseBills.payment.amount), { target: { value: '100' } })
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.purchaseBills.payment.save }))

    await waitFor(() => expect(payMutate).toHaveBeenCalledTimes(1))
    const call = payMutate.mock.calls[0][0]
    expect(call.id).toBe('pb-1')
    expect(call.payload).toMatchObject({ amount: 100 })
    expect(call.payload.paidAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('WHEN the payment dialog opens THEN the action is "Zahlung erfassen" and the amount is a marked required field', () => {
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Zahlung erfassen' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: deFinance.purchaseBills.payment.title })).toBeInTheDocument()
    const amount = within(dialog).getByLabelText(deFinance.purchaseBills.payment.amount)
    expect(amount).toHaveAttribute('aria-required', 'true')
    expect(within(dialog).getByText(deFinance.purchaseBills.payment.amount).className).toMatch(/after:content/)
  })

  it('WHEN the server rejects the payment THEN the translated error stays in the dialog', async () => {
    payMutate.mockRejectedValue(new Error('boom'))
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.markAsPaid }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: deFinance.purchaseBills.payment.save }))

    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument()
  })

  it('WHEN the bill has payments THEN the history shows date, amount and user', async () => {
    mockQuery({
      data: {
        ...postedBill,
        paid_amount: '100.00',
        open_amount: '170.00',
        payments: [
          {
            id: 'pay-1',
            paid_at: '2026-12-01T00:00:00.000Z',
            amount: '100.00',
            discount_amount: '0.00',
            note: null,
            recorded_by_user: { id: 'u1', firstName: 'Anna', lastName: 'Buchhalter', email: 'a@example.com' },
            cancelled_at: null,
            cancelled_by_user: null,
            cancel_reason: null,
            createdAt: '2026-12-01T10:00:00.000Z',
          },
        ],
      },
      isLoading: false,
      error: null,
    })
    renderPage()

    const row = screen.getByTestId('purchase-payment-pay-1')
    expect(row).toHaveTextContent('Anna Buchhalter')
    expect(row).toHaveTextContent(/100,00/)
    expect(screen.getByText(deFinance.purchaseBills.list.statusPartiallyPaid)).toBeInTheDocument()
  })

  it('WHEN a posted bill has no payments THEN the detail shows the same Offen status as the list', () => {
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    expect(screen.getByText(deFinance.purchaseBills.list.statusUnpaid)).toBeInTheDocument()
    expect(screen.queryByText('Gebucht')).not.toBeInTheDocument()
  })

  it('WHEN the bill is paid THEN there is no Mark as paid button', () => {
    mockQuery({ data: { ...postedBill, status: 'PAID' }, isLoading: false, error: null })
    renderPage()

    expect(screen.queryByRole('button', { name: deFinance.actions.markAsPaid })).not.toBeInTheDocument()
  })
  // AUT-1539: unit-only parts of the cancel flow; the dialog, error and history states are covered by purchase-bill-cancel.spec.ts.
  it('WHEN a posted, unpaid bill is cancelled THEN the trimmed reason is sent', async () => {
    cancelBillMutate.mockResolvedValue({ id: 'pb-1' })
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: CANCEL.action }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(CANCEL.reason), { target: { value: ' Zahlendreher ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL.confirm }))

    await waitFor(() => expect(cancelBillMutate).toHaveBeenCalledWith({ id: 'pb-1', reason: 'Zahlendreher' }))
  })

  // AUT-2878: the counter-entry step of the cancel dialog after a locked month.
  describe('counter-entry in the cancel dialog', () => {
    const openLockedDialog = async () => {
      cancelBillMutate.mockRejectedValue({ response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' } } })
      mockQuery({ data: postedBill, isLoading: false, error: null })
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: CANCEL.action }))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(CANCEL.reason), { target: { value: 'Zahlendreher' } })
      fireEvent.click(within(dialog).getByRole('button', { name: CANCEL.confirm }))
      await within(dialog).findByRole('button', { name: deFinance.purchaseBills.counterEntry.confirm })
      // The new date field's mount effect must have run, or it overwrites the text a test types right away.
      await act(async () => {})
      return dialog
    }

    it('WHEN the date is valid THEN the counter-entry is created with the open-month date', async () => {
      counterEntryMutate.mockResolvedValue({ id: 'pb-rev' })
      const dialog = await openLockedDialog()
      expect(within(dialog).getByLabelText(deFinance.purchaseBills.counterEntry.dateLabel)).toHaveValue('01.12.2026')

      fireEvent.click(within(dialog).getByRole('button', { name: deFinance.purchaseBills.counterEntry.confirm }))

      await waitFor(() =>
        expect(counterEntryMutate).toHaveBeenCalledWith({ id: 'pb-1', invoiceDate: '2026-12-01', reason: 'Zahlendreher' }),
      )
    })

    it('WHEN the typed date is no real date THEN nothing is sent, not even with Enter', async () => {
      const dialog = await openLockedDialog()
      const date = within(dialog).getByLabelText(deFinance.purchaseBills.counterEntry.dateLabel)
      fireEvent.change(date, { target: { value: '31.11.2026' } })

      fireEvent.click(within(dialog).getByRole('button', { name: deFinance.purchaseBills.counterEntry.confirm }))
      fireEvent.submit(date.closest('form') as HTMLFormElement)

      expect(counterEntryMutate).not.toHaveBeenCalled()
      expect(cancelBillMutate).toHaveBeenCalledTimes(1)
    })
  })

  it.each([
    ['a bill with a counter-entry', { reversals: [{ id: 'pb-rev' }] }],
    ['a counter-entry', { reverses_invoice_id: 'pb-0', reverses_invoice: { id: 'pb-0' } }],
  ])('WHEN the bill is %s THEN there is no cancel and no payment button', (_name, overrides) => {
    mockQuery({ data: { ...postedBill, ...overrides }, isLoading: false, error: null })
    renderPage()

    expect(screen.queryByRole('button', { name: CANCEL.action })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.markAsPaid })).not.toBeInTheDocument()
  })

  it.each([
    ['posted with an active payment', { status: 'POSTED', payments: [activePayment], paid_amount: '40.00' }],
    ['paid', { status: 'PAID', payments: [activePayment], paid_amount: '270.00', open_amount: '0.00' }],
  ])('WHEN the bill is %s THEN there is no cancel button, only the hint', (_name, overrides) => {
    mockQuery({ data: { ...postedBill, ...overrides }, isLoading: false, error: null })
    renderPage()

    expect(screen.queryByRole('button', { name: CANCEL.action })).not.toBeInTheDocument()
    expect(screen.getByTestId('purchase-bill-cancel-hint')).toBeInTheDocument()
  })

  it('WHEN Als Entwurf kopieren is clicked on a cancelled bill THEN the new draft opens', async () => {
    copyMutate.mockResolvedValue({ id: 'draft-9' })
    mockQuery({ data: { ...postedBill, status: 'CANCELLED', cancelled_at: '2026-12-09T09:30:00.000Z', cancel_reason: 'x' }, isLoading: false, error: null })
    renderPage()

    expect(screen.queryByRole('button', { name: CANCEL.action })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: CANCEL.copyAsDraft }))

    await waitFor(() => expect(copyMutate).toHaveBeenCalledWith('pb-1'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/purchase-bills/draft-9'))
  })

  it.each<FixtureRole>(['TECH', 'DEMO'])('WHEN the role %s lacks the permission THEN no cancel or copy button shows', (denied) => {
    role = denied
    mockQuery({ data: postedBill, isLoading: false, error: null })
    renderPage()
    expect(screen.queryByRole('button', { name: CANCEL.action })).not.toBeInTheDocument()
    cleanup()
    mockQuery({ data: { ...postedBill, status: 'CANCELLED', cancelled_at: '2026-12-09T09:30:00.000Z', cancel_reason: 'x' }, isLoading: false, error: null })
    renderPage()
    expect(screen.queryByRole('button', { name: CANCEL.copyAsDraft })).not.toBeInTheDocument()
  })

  it('WHEN SALES opens a posted bill with a payment THEN neither record nor cancel payment is offered', () => {
    role = 'SALES'
    mockQuery({ data: { ...postedBill, paid_amount: '100.00', open_amount: '224.00', payments: [activePayment] } })
    renderPage()
    expect(screen.getByTestId('purchase-payment-pay-1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.markAsPaid })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.purchaseBills.payment.cancel })).not.toBeInTheDocument()
  })

  describe('bill marked "do not pay" (AUT-4911)', () => {
    const HOLD = deFinance.purchaseBills.hold
    const PAYMENT = deFinance.purchaseBills.payment
    const hold = { reason: 'WRONG_PRICE', note: 'Angebot 80 €', until: null, held_amount: '324.00', payable_amount: '0.00' }
    const button = (name: string) => screen.queryByRole('button', { name })
    const open = (data: Record<string, unknown>) => {
      mockQuery({ data: { ...postedBill, ...data } })
      renderPage()
    }
    const chooseReason = async (reason: string) => {
      fireEvent.keyDown(screen.getByRole('combobox', { name: HOLD.reason }), { key: 'ArrowDown' })
      fireEvent.click(await screen.findByRole('option', { name: reason }))
    }
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

    it('WHEN SALES holds 200 of the bill THEN reason and amount are sent and the payable rest is shown', async () => {
      role = 'SALES'
      open({})
      fireEvent.click(button(HOLD.action)!)
      expect(screen.getByText(HOLD.errors.reasonRequired)).toBeInTheDocument()
      expect(button(HOLD.save)).toBeDisabled()

      await chooseReason(HOLD.reasons.WRONG_QUANTITY)
      type(HOLD.amount, '200')
      expect(screen.getByRole('status')).toHaveTextContent(/124,00/)
      fireEvent.click(button(HOLD.save)!)

      expect(holdMutate.mock.calls[0][0]).toEqual({ reason: 'WRONG_QUANTITY', note: null, amount: 200, until: null })
    })

    it('WHEN the reason is "other" or the amount is too high THEN saving is blocked with the reason', async () => {
      open({})
      fireEvent.click(button(HOLD.action)!)
      await chooseReason(HOLD.reasons.OTHER)
      expect(screen.getByText(HOLD.errors.noteRequired)).toBeInTheDocument()
      type(HOLD.note, 'Rücksprache')
      type(HOLD.amount, '324,01')
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(/324,00/)
      type(HOLD.amount, '')
      fireEvent.click(button(HOLD.save)!)
      expect(holdMutate.mock.calls[0][0]).toMatchObject({ reason: 'OTHER', note: 'Rücksprache', amount: null })
    })

    it('WHEN the bill is held THEN SALES sees the mark but can neither change nor remove it', () => {
      role = 'SALES'
      open({ hold })
      const notice = screen.getByTestId('purchase-bill-hold')
      expect(notice).toHaveTextContent(HOLD.reasons.WRONG_PRICE)
      expect(notice).toHaveTextContent('Angebot 80 €')
      for (const name of [HOLD.action, HOLD.edit, HOLD.release]) expect(button(name)).not.toBeInTheDocument()
    })

    it('WHEN ACCOUNTING removes the mark THEN the note is sent', () => {
      role = 'ACCOUNTING'
      open({ hold, hold_credit_received: true })
      expect(screen.getByText(HOLD.creditReceived)).toBeInTheDocument()
      fireEvent.click(button(HOLD.release)!)
      const dialog = within(screen.getByRole('dialog'))
      fireEvent.change(dialog.getByLabelText(HOLD.note), { target: { value: ' Geklärt ' } })
      fireEvent.click(dialog.getByRole('button', { name: HOLD.release }))
      expect(releaseMutate.mock.calls[0][0]).toBe('Geklärt')
    })

    it('WHEN the mark ran out THEN the bill says so and can be held again', () => {
      role = 'SALES'
      open({ hold: null, hold_expired: true })
      expect(screen.getByText(HOLD.expired)).toBeInTheDocument()
      expect(button(HOLD.action)).toBeInTheDocument()
    })

    it.each([
      ['paid', { status: 'PAID', open_amount: '0.00' }],
      ['reversed', { reversals: [{ id: 'r1', vendor_invoice_number: 'X' }] }],
    ])('WHEN the bill is %s THEN it cannot be held', (_, data) => {
      open(data)
      expect(button(HOLD.action)).not.toBeInTheDocument()
    })

    it('WHEN a held bill is paid THEN it needs the confirmation and a note', async () => {
      payMutate.mockResolvedValue({ id: 'pb-1' })
      open({ hold })
      fireEvent.click(button(deFinance.actions.markAsPaid)!)
      expect(screen.getByText(PAYMENT.errors.holdUnconfirmed)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('checkbox', { name: HOLD.payAnyway }))
      expect(screen.getByText(PAYMENT.errors.holdNoteRequired)).toBeInTheDocument()
      type(PAYMENT.note, 'Schon überwiesen')
      fireEvent.click(button(PAYMENT.save)!)

      await waitFor(() => expect(payMutate).toHaveBeenCalledTimes(1))
      expect(payMutate.mock.calls[0][0].payload).toMatchObject({ amount: 324, confirmHold: true, note: 'Schon überwiesen' })
    })

    it('WHEN only a part is held THEN the payable rest is proposed and paid without a question', async () => {
      payMutate.mockResolvedValue({ id: 'pb-1' })
      open({ hold: { ...hold, held_amount: '24.00', payable_amount: '300.00' } })
      fireEvent.click(button(deFinance.actions.markAsPaid)!)
      expect(screen.getByLabelText(PAYMENT.amount)).toHaveValue('300,00')
      expect(screen.queryByRole('checkbox', { name: HOLD.payAnyway })).not.toBeInTheDocument()
      fireEvent.click(button(PAYMENT.save)!)

      await waitFor(() => expect(payMutate).toHaveBeenCalledTimes(1))
      expect(payMutate.mock.calls[0][0].payload).toEqual({ amount: 300, paidAt: formatLocalDateInZone(new Date(), 'Europe/Vienna') })
    })
  })

  it('WHEN a member may post but not edit THEN the draft is read-only with Rechnung buchen', () => {
    custom = POST_ONLY()
    mockQuery({ data: { ...postedBill, status: 'DRAFT' } })
    renderPage()
    expect(screen.getByRole('button', { name: deFinance.actions.postBill })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('WHEN ACCOUNTING opens a posted bill THEN Als bezahlt markieren is offered and no post button', () => {
    role = 'ACCOUNTING'
    mockQuery({ data: postedBill })
    renderPage()
    expect(screen.getByRole('button', { name: deFinance.actions.markAsPaid })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.actions.postBill })).not.toBeInTheDocument()
  })

  describe('posting a draft from the read-only view (AUT-1521)', () => {
    const draft = { ...postedBill, status: 'DRAFT' }
    const postMutate = vi.fn()

    async function confirmPost(label: string) {
      custom = POST_ONLY()
      vi.mocked(purchaseInvoicesApi.usePostPurchaseInvoice).mockReturnValue(
        { mutateAsync: postMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.usePostPurchaseInvoice>,
      )
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: deFinance.actions.postBill }))
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: label }))
    }

    it('WHEN the totals match THEN the post is sent without acknowledgement and a success toast is shown', async () => {
      postMutate.mockResolvedValue({})
      mockQuery({ data: { ...draft, document_total: postedBill.total_amount } })
      await confirmPost(deFinance.actions.postBill)
      await waitFor(() => expect(postMutate).toHaveBeenCalledWith({ id: 'pb-1', acknowledgeTotalDifference: false }))
      expect(toast.success).toHaveBeenCalledWith(deFinance.purchaseBills.form.toast.billPosted)
    })

    it('WHEN the document total differs THEN the dialog names the difference and the post acknowledges it', async () => {
      postMutate.mockResolvedValue({})
      mockQuery({ data: { ...draft, document_total: '300.00' } })
      await confirmPost(deFinance.purchaseBills.form.postAnyway)
      await waitFor(() => expect(postMutate).toHaveBeenCalledWith({ id: 'pb-1', acknowledgeTotalDifference: true }))
      expect(toast.success).toHaveBeenCalledWith(deFinance.purchaseBills.form.toast.billPosted)
    })

    it('WHEN the document total is 1 cent off THEN one click rounds to the document total (AUT-3265)', async () => {
      postMutate.mockResolvedValue({})
      mockQuery({ data: { ...draft, document_total: '323.99' } })
      await confirmPost(deFinance.purchaseBills.form.postRound)
      await waitFor(() =>
        expect(postMutate).toHaveBeenCalledWith({ id: 'pb-1', acknowledgeTotalDifference: false, roundToDocumentTotal: true }),
      )
      expect(screen.queryByRole('button', { name: deFinance.purchaseBills.form.postAnyway })).not.toBeInTheDocument()
    })

    it('WHEN a bill was rounded THEN the detail names the rounding line and totals it apart (AUT-3265)', () => {
      const rounding = {
        id: 'l3', description: 'Rundung', quantity: '-1', unit_price: '0.01', tax_rate: 0, line_total: '-0.01', is_rounding: true,
      }
      mockQuery({ data: { ...postedBill, total_amount: '323.99', lines: [...postedBill.lines, rounding] } })
      renderPage()

      expect(screen.getAllByText(deFinance.purchaseBills.detail.totals.rounding)).toHaveLength(2)
      const totals = screen.getByLabelText(deFinance.purchaseBills.detail.totals.title)
      expect(totals.textContent?.replace(/\s/g, ' ')).toContain('Rundung-€ 0,01')
      expect(totals).not.toHaveTextContent('USt 0 %')
    })

    it('WHEN the server rejects the post THEN the error toast is shown', async () => {
      postMutate.mockRejectedValue(new Error('boom'))
      mockQuery({ data: draft })
      await confirmPost(deFinance.actions.postBill)
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('gebucht')))
    })
  })

  describe('payment lock date (AUT-4614)', () => {
    const PAYMENT = deFinance.purchaseBills.payment
    const lockedError = { response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2027-01-31' } } }
    const paid = {
      ...postedBill,
      invoice_date: '2027-01-05',
      paid_amount: '100.00',
      open_amount: '224.00',
      payments: [{ ...activePayment, paid_at: '2027-01-20T00:00:00.000Z' }],
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      // Still 9 February in UTC, already 10 February in Vienna.
      vi.setSystemTime(new Date('2027-02-09T23:30:00.000Z'))
      mockQuery({ data: paid, isLoading: false, error: null })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    const openCancel = () => {
      renderPage()
      fireEvent.click(within(screen.getByTestId('purchase-payment-pay-1')).getByRole('button', { name: PAYMENT.cancel }))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(PAYMENT.cancelReason), { target: { value: 'Fehlbuchung' } })
      return dialog
    }

    it.each([
      [
        'names another bank account and a prepayment',
        {
          difference_kind: 'NONE',
          prepaid_amount: '24.00',
          payable_amount: '300.00',
          bank_mismatch: { vendor_iban: 'AT** **** 1111', unknown_ibans: ['AT** **** 2222'] },
        },
        [/AT\*\* \*\*\*\* 2222.*AT\*\* \*\*\*\* 1111/, /bereits bezahlt: .*24,00/],
      ],
      ['could not be read', null, [new RegExp(deFinance.purchaseBills.eInvoice.bank.notChecked)]],
    ])('WHEN the e-invoice %s THEN the payment dialog says so (AUT-4302)', (_case, e_invoice, warnings) => {
      mockQuery({ data: { ...postedBill, supplier_e_invoice_receipt_id: 'receipt-1', e_invoice } })
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: deFinance.actions.markAsPaid }))

      const dialog = screen.getByRole('dialog')
      for (const warning of warnings) expect(dialog).toHaveTextContent(warning)
    })

    it('WHEN a payment is cancelled THEN today of the company time zone is pre-filled and sent', async () => {
      cancelMutate.mockResolvedValue({ id: 'pb-1' })
      const dialog = openCancel()
      expect(within(dialog).getByRole('textbox', { name: PAYMENT.cancelDate })).toHaveValue('10.02.2027')

      fireEvent.click(within(dialog).getByRole('button', { name: PAYMENT.cancelConfirm }))

      await waitFor(() =>
        expect(cancelMutate).toHaveBeenCalledWith({ id: 'pb-1', paymentId: 'pay-1', reason: 'Fehlbuchung', cancelledOn: '2027-02-10' }),
      )
    })

    it('WHEN the cancellation day is locked THEN the dialog names the month and asks for an open day', async () => {
      cancelMutate.mockRejectedValue(lockedError)
      const dialog = openCancel()
      const date = within(dialog).getByRole('textbox', { name: PAYMENT.cancelDate })
      fireEvent.change(date, { target: { value: '30.01.2027' } })
      fireEvent.blur(date)
      fireEvent.click(within(dialog).getByRole('button', { name: PAYMENT.cancelConfirm }))

      const alert = await within(dialog).findByRole('alert')
      expect(alert).toHaveTextContent('Jänner 2027 ist gesperrt')
      expect(alert).toHaveTextContent('31.01.2027')
      expect(alert).toHaveTextContent('Offenen Tag wählen')
    })

    it('WHEN the payment day is locked THEN the dialog names the month and points to the note', async () => {
      payMutate.mockRejectedValue(lockedError)
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: deFinance.actions.markAsPaid }))
      const dialog = screen.getByRole('dialog')
      const date = within(dialog).getByRole('textbox', { name: PAYMENT.date })
      fireEvent.change(date, { target: { value: '30.01.2027' } })
      fireEvent.blur(date)
      fireEvent.click(within(dialog).getByRole('button', { name: PAYMENT.save }))

      const alert = await within(dialog).findByRole('alert')
      expect(alert).toHaveTextContent('Jänner 2027 ist gesperrt')
      expect(alert).toHaveTextContent('echten Zahltag in die Notiz')
    })
  })
})
