import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SalesOrder } from '@/api/types'
import { accessForRole } from '@/access/test-access'
import { RecordPage } from '@/components/page/RecordPage'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { createSalesOrderCheckoutAction, createSalesOrderHandOverAction } from '@/features/actions/sales-order-row-actions'
import { i18n } from '@/lib/i18n'
import { deSales } from '@/test/de-sales'
import { CreditLimitDialog } from './CreditLimitDialog'
import { setCreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'
import type { Outstanding, SalesOrderMainAction } from './sales-order-main-action'
import { summarizeTax } from './sales-order-tax'
import { registerOrderFlush, saveOfUnsavedOrder } from './sales-order-edit-flush'
import { SalesOrderLiveTotals, useSalesOrderMainAction, type SalesOrderBarActions, type SalesOrderTotals } from './SalesOrderTotalsBar'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'
import { useSalesOrderSteps } from './use-sales-order-steps'

const payments = vi.hoisted(() => ({ rows: [] as unknown[] }))
const advance = vi.hoisted(() => vi.fn())
vi.mock('@/api/down-payments', () => ({ useDownPayments: () => ({ data: payments.rows }) }))
vi.mock('@/api/sales-orders', async (original) => ({
  ...(await original<typeof import('@/api/sales-orders')>()),
  useAdvanceSalesOrderStatus: () => ({ mutateAsync: advance, isPending: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const detail = deSales.orders.detail
const next = detail.next
const order = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'so-1',
    order_number: 'SO-1',
    status: 'CONFIRMED',
    customer: { type: 'PRIVATE', block_level: 'NONE' },
    bill_to_customer: null,
    items: [{ id: 'l1', catalog_item_id: 'part-1' }],
    invoice: null,
    ...overrides,
  }) as unknown as SalesOrder

const onOrderParts = vi.fn()
const onCreatePartialInvoice = vi.fn()
const runCheckout = vi.fn()
const checkoutStep = (reason: string | null = null): SalesOrderCheckoutStep => ({
  loading: false, offered: true, walkIn: false, reason, opened: null, close: vi.fn(),
  action: createSalesOrderCheckoutAction(i18n.getFixedT('de', 'sales')),
  record: { id: 'so-1' },
  context: { run: runCheckout },
  access: accessForRole('ADMIN'),
})

const runHandOver = vi.fn()
const handOverStep = (record: SalesOrder) => ({
  opening: false, opened: null, close: vi.fn(), record,
  action: createSalesOrderHandOverAction(i18n.getFixedT('de', 'sales')),
  context: { run: runHandOver },
  access: accessForRole('ADMIN'),
})

type Situation = Partial<Omit<SalesOrderBarActions, 'checkout' | 'handOver'>> & {
  checkout?: SalesOrderCheckoutStep
  outstanding?: Outstanding
  totals?: SalesOrderTotals
}
/** 100 net, 20 % VAT: 120 gross. */
const TOTALS: SalesOrderTotals = { summary: summarizeTax([{ net: 100, rate: 20 }]), subtotal: 100, discount: 0 }

/** The frame with the real steps, main button and live amounts, as the page puts them together. */
function Page({ value, situation, children }: { value: SalesOrder; situation: Situation; children?: ReactNode }) {
  const { outstanding = 'none', totals = TOTALS, checkout = checkoutStep(), ...rest } = situation
  const actions = {
    next: { main: null, beside: null, reason: null } as SalesOrderMainAction,
    supply: { kind: 'available' as const },
    preparedOrderId: null, openDownPaymentId: null, pending: false, linesBlock: null, confirming: false,
    onCreateInvoice: vi.fn(), onOrderParts, onConfirmAndOrder: vi.fn(),
    ...rest,
    checkout,
    handOver: handOverStep(value),
  }
  const mainAction = useSalesOrderMainAction(value, actions)
  const steps = useSalesOrderSteps(value, { ...actions, busy: false, advancing: false, editorBlocked: actions.linesBlock !== null, onCreatePartialInvoice })
  return (
    <RecordPage
      back={{ to: '/sales-orders', label: 'back' }}
      title={value.order_number}
      statusLabel="Status"
      status={value.status}
      actions={steps.actions}
      mainAction={mainAction}
      unsaved={() => saveOfUnsavedOrder(value.id)}
      totals="live"
    >
      {children}
      <SalesOrderLiveTotals order={value} totals={totals} outstanding={outstanding} />
    </RecordPage>
  )
}

const client = new QueryClient()
const tree = (situation: Situation = {}, value = order(), children?: ReactNode) => (
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <Page value={value} situation={situation}>{children}</Page>
      <EntityActionConfirmHost />
      <CreditLimitDialog />
    </MemoryRouter>
  </QueryClientProvider>
)
const show = (...args: Parameters<typeof tree>) => render(tree(...args))
const bar = () => within(screen.getByTestId('document-totals'))
const main = () => screen.getByTestId('page-main-action')
const barSteps = () => bar().getAllByRole('button').map((button) => button.textContent)
const openMore = () => fireEvent.keyDown(screen.getByRole('button', { name: detail.moreActions }), { key: 'Enter' })
const ORDER_PARTS = { next: { main: 'orderParts', beside: null, reason: null } } as const

describe('bottom bar of the sales order (AUT-4741)', () => {
  beforeEach(() => {
    payments.rows = []
    for (const mock of [onOrderParts, onCreatePartialInvoice, runCheckout, runHandOver, advance]) mock.mockReset()
  })
  afterEach(() => {
    act(() => setCreditLimitWarning(null))
    cleanup()
    vi.unstubAllGlobals()
  })

  it('WHEN nothing was paid THEN gross is the amount and no second one stands beside it', () => {
    show()
    expect(screen.getByTestId('order-total-gross')).toHaveTextContent('€ 120,00')
    expect(screen.queryByTestId('order-total-due')).not.toBeInTheDocument()
  })

  it.each([
    ['open', 120, 'Unbezahlt'],
    ['paid', 0, 'Bezahlt'],
  ] as const)('WHEN the invoice is %s as a whole THEN its state stands beside gross instead of a second sum', (_name, outstanding, state) => {
    show({ outstanding }, order({ status: 'INVOICED', invoice: { id: 'inv-1', status: 'ISSUED' } }))
    expect(screen.getByText(state)).toBeInTheDocument()
    expect(screen.queryByTestId('order-total-due')).not.toBeInTheDocument()
  })

  it('WHEN one down payment is paid and one is open THEN the money received lowers the amount to pay', () => {
    payments.rows = [{ status: 'PAID', gross: '50.00', paid: '50.00' }, { status: 'OPEN', gross: '30.00', paid: '10.00' }]
    show()
    expect(screen.getByTestId('order-total-down-payment')).toHaveTextContent('−€ 60,00')
    expect(screen.getByTestId('order-total-down-payment-open')).toHaveTextContent('€ 20,00')
    expect(screen.getByTestId('order-total-due')).toHaveTextContent(`${deSales.orders.totals.due}€ 60,00`)
  })

  it('WHEN more was paid than the order is worth THEN it is a credit, not a negative amount', () => {
    payments.rows = [{ status: 'PAID', gross: '150.00', paid: '150.00' }]
    show()
    expect(screen.getByTestId('order-total-due')).toHaveTextContent(`${deSales.orders.totals.credit}€ 30,00`)
  })

  it('WHEN the invoice is partly paid THEN its open amount counts and the button leads to it', () => {
    show(
      { next: { main: 'recordPayment', beside: null, reason: null }, outstanding: 45 },
      order({ status: 'INVOICED', invoice: { id: 'inv-1', status: 'PARTIALLY_PAID' } }),
    )
    expect(screen.getByTestId('order-total-due')).toHaveTextContent('€ 45,00')
    expect(screen.getByRole('link', { name: next.recordPayment })).toHaveAttribute('href', '/sales/invoices/inv-1')
  })

  it.each([
    ['openDownPayment', { openDownPaymentId: 'dp-1' }, 'downPaymentOpen', next.openDownPayment, '/sales/invoices/dp-1', next.reason.downPaymentOpen],
    ['openSupplierOrder', { preparedOrderId: 'po-1' }, 'notSent', next.openSupplierOrder, '/purchase-orders/po-1', next.reason.notSent],
  ] as const)('WHEN the step is %s THEN the button leads there and the reason describes it', (kind, ids, reason, label, href, text) => {
    show({ next: { main: kind, beside: null, reason }, ...ids })
    const link = screen.getByRole('link', { name: label })
    expect(link).toHaveAttribute('href', href)
    expect(link).toHaveAccessibleDescription(text)
  })

  it.each([
    [{ kind: 'ordered', expected: '2026-10-08', overdueSince: null }, /^Teile kommen Do\.?, 08\.10\.?$/],
    [{ kind: 'ordered', expected: '2026-10-20', overdueSince: '2026-10-08' }, /^Lieferung überfällig seit Do\.?, 08\.10\.?$/],
    [{ kind: 'ordered', expected: null, overdueSince: '2026-10-08' }, /^Lieferung überfällig seit Do\.?, 08\.10\.?$/],
    [{ kind: 'ordered', expected: null, overdueSince: null }, /^Teile sind bestellt, kein Termin$/],
    [{ kind: 'ordered', expected: undefined, overdueSince: null }, /^Teile sind bestellt$/],
  ] as const)('WHEN the parts are on the way (%o) THEN the bar says when they arrive, without a button', (supply, text) => {
    show({ next: { main: null, beside: null, reason: 'onTheWay' }, supply })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(bar().queryByRole('button')).not.toBeInTheDocument()
    expect(bar().queryByRole('link')).not.toBeInTheDocument()
  })

  it('WHEN Ctrl+Enter is pressed THEN the main action runs, also from a field', () => {
    show(ORDER_PARTS, order(), <input aria-label="Menge" />)
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge' }), { key: 'Enter', ctrlKey: true })
    expect(onOrderParts).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a text area saves its text', <textarea key="t" aria-label="Notiz" />, 'Notiz'],
    ['a dialog is open', <div key="d" role="dialog"><input aria-label="Preis" /></div>, 'Preis'],
  ])('WHEN %s THEN Ctrl+Enter leaves the main action alone', (_name, beside, field) => {
    show(ORDER_PARTS, order(), beside)
    fireEvent.keyDown(screen.getByRole('textbox', { name: field }), { key: 'Enter', ctrlKey: true })
    expect(onOrderParts).not.toHaveBeenCalled()
  })

  it('WHEN Ctrl+Enter is pressed in the description of a line THEN the main action runs', () => {
    show(ORDER_PARTS, order(), <textarea data-main-action-shortcut aria-label="Beschreibung" />)
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Beschreibung' }), { key: 'Enter', ctrlKey: true })
    expect(onOrderParts).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['are saved', true, 1],
    ['cannot be saved', false, 0],
  ])('WHEN Ctrl+Enter meets unsaved lines that %s THEN it runs only after the save', async (_name, saved, runs) => {
    const flush = vi.fn(async () => saved)
    const unregister = registerOrderFlush('so-1', flush, { hasUnsaved: () => true, savedOrder: async () => order() })
    const page = (pending: boolean) => tree({ ...ORDER_PARTS, pending })
    const { rerender } = render(page(true))
    await act(async () => void fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true }))
    expect(flush).toHaveBeenCalledTimes(1)
    expect(onOrderParts).not.toHaveBeenCalled()
    rerender(page(false))
    expect(onOrderParts).toHaveBeenCalledTimes(runs)
    unregister()
  })

  it('WHEN the step only moves the order on THEN its reason describes the button', () => {
    show({ next: { main: 'advance', beside: null, reason: 'partsMissing' } })
    expect(main().querySelector('button')).toHaveAccessibleDescription(next.reason.partsMissing)
  })

  it('WHEN the open amount of the invoice is not loaded THEN the bar says so and names no amount to pay', () => {
    payments.rows = [{ status: 'DEDUCTED', gross: '50.00', paid: '50.00' }]
    show({ next: { main: null, beside: null, reason: 'amountUnknown' }, outstanding: 'failed' }, order({ status: 'INVOICED' }))
    expect(screen.getByText(next.reason.amountUnknown)).toBeInTheDocument()
    expect(screen.queryByTestId('order-total-due')).not.toBeInTheDocument()
  })

  it('WHEN the order is being confirmed THEN the button is locked and shows that it works', () => {
    show({ next: { main: 'confirmAndOrder', beside: null, reason: null }, confirming: true })
    expect(main().querySelector('button')).toBeDisabled()
    expect(main().querySelector('.animate-spin')).toBeInTheDocument()
  })

  it.each(['conflict', 'failed', 'invalid'] as const)('WHEN the lines are held back (%s) THEN the button says why', (linesBlock) => {
    show({ ...ORDER_PARTS, pending: true, linesBlock })
    expect(main().querySelector('button')).toHaveAccessibleDescription(next.reason.lines[linesBlock])
  })

  it('WHEN the lines hold back a quote THEN its button points to the reason too', () => {
    show({ next: { main: 'convertQuote', beside: null, reason: null }, pending: true, linesBlock: 'invalid' }, order({ status: 'QUOTE' }))
    expect(main().querySelector('button')).toHaveAccessibleDescription(next.reason.lines.invalid)
  })

  it('WHEN a save runs, or the step only opens a page, THEN nothing is said about the lines', () => {
    const { rerender } = show({ ...ORDER_PARTS, pending: true, linesBlock: 'saving' })
    expect(main().querySelector('button')).not.toHaveAccessibleDescription()
    rerender(tree({ next: { main: 'openSupplierOrder', beside: null, reason: 'notSent' }, linesBlock: 'invalid', preparedOrderId: 'po-1' }))
    expect(main().querySelector('a')).toHaveAccessibleDescription(next.reason.notSent)
  })

  it('WHEN edits are still being saved THEN the main action waits', () => {
    show({ ...ORDER_PARTS, pending: true })
    expect(main().querySelector('button')).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(onOrderParts).not.toHaveBeenCalled()
  })

  it('WHEN the lines have a discount THEN it stands before net with the sum it is taken from', () => {
    show({ totals: { ...TOTALS, subtotal: 125, discount: 25 } })
    expect(bar().getAllByRole('term').map((term) => term.textContent)).toEqual([
      deSales.orders.create.subtotal, deSales.orders.create.columns.discount, deSales.orders.totals.net, 'USt. 20 %', deSales.orders.totals.gross,
    ])
    expect(screen.getByTestId('sales-order-discount-total')).toHaveTextContent('−€ 25,00')
  })

  it('WHEN the VAT of a new line is not known yet THEN gross waits and says why', () => {
    show({ totals: { ...TOTALS, summary: { ...TOTALS.summary, complete: false } } })
    expect(screen.getByTestId('order-total-gross')).toHaveTextContent('–')
    expect(screen.getByTestId('order-total-gross-reason')).toHaveTextContent(deSales.orders.totals.grossPendingLine)
  })

  it.each([['COMPANY', true], ['PRIVATE', false]] as const)('WHEN the customer is %s THEN net stands out: %s', (type, stands) => {
    show({}, order({ customer: { type, block_level: 'NONE' } }))
    expect(screen.getByTestId('order-total-net').className.includes('font-semibold')).toBe(stands)
  })

  const PARTIAL: Situation = { next: { main: 'orderParts', beside: 'partialInvoice', reason: null } }
  const CHECKOUT: Situation = { next: { main: 'createInvoice', beside: 'checkout', reason: null } }
  const ADVANCE: Situation = { next: { main: 'createInvoice', beside: 'advance', reason: null } }
  const orderPartsLabel = deSales.counterParts.order

  it.each([
    ['the partial invoice', PARTIAL, detail.partial.action, orderPartsLabel],
    ['"Kassieren"', CHECKOUT, detail.checkout.action, detail.createInvoice],
    ['the next status', ADVANCE, detail.advance.start, detail.createInvoice],
  ])('WHEN %s is the second step THEN it stands as a quiet button left of the main one', (_name, situation, quiet, filled) => {
    show(situation)
    expect(barSteps()).toEqual([quiet, filled])
    expect(bar().getByRole('button', { name: quiet })).not.toHaveClass('bg-primary')
    expect(bar().getByRole('button', { name: filled })).toHaveClass('bg-primary')
    expect(main()).not.toHaveTextContent(quiet)
  })

  it.each([
    ['the partial invoice', PARTIAL, detail.partial.action],
    ['"Kassieren"', CHECKOUT, detail.checkout.action],
  ])('WHEN the window is a phone THEN %s stands in "⋯" and the bar keeps only the main button', (_name, situation, quiet) => {
    vi.stubGlobal('innerWidth', 390)
    show(situation)
    expect(bar().getAllByRole('button')).toHaveLength(1)
    openMore()
    expect(screen.getByRole('menuitem', { name: quiet })).toBeInTheDocument()
  })

  it('WHEN the window is a phone THEN the next status stands only at the badge', async () => {
    vi.stubGlobal('innerWidth', 390)
    show(ADVANCE)
    expect(bar().getAllByRole('button')).toHaveLength(1)
    openMore()
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(0)
    expect(screen.queryByRole('menuitem', { name: detail.advance.start })).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    fireEvent.keyDown(screen.getByRole('button', { name: 'Status' }), { key: 'Enter' })
    expect(screen.getByRole('menuitem', { name: detail.advance.start })).toBeInTheDocument()
  })

  it('WHEN the partial invoice is chosen THEN it asks first and then bills this order', () => {
    show(PARTIAL)
    fireEvent.click(bar().getByRole('button', { name: detail.partial.action }))
    expect(onCreatePartialInvoice).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: detail.createInvoice }))
    expect(onCreatePartialInvoice).toHaveBeenCalledWith(expect.objectContaining({ id: 'so-1' }))
  })

  it('WHEN "Kassieren" is chosen THEN it runs', () => {
    show(CHECKOUT)
    fireEvent.click(bar().getByRole('button', { name: detail.checkout.action }))
    expect(runCheckout).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the partial invoice', PARTIAL, detail.partial.action],
    ['"Kassieren"', CHECKOUT, detail.checkout.action],
    ['the next status', ADVANCE, detail.advance.start],
  ])('WHEN edits are still being saved THEN %s waits too', (_name, situation, quiet) => {
    show({ ...situation, pending: true })
    expect(bar().getByRole('button', { name: quiet })).toBeDisabled()
  })

  it('WHEN the handover is the step THEN its button starts it, and not while the lines are saved (AUT-4530)', () => {
    const HAND_OVER = { next: { main: 'handOver', beside: null, reason: null } } as const
    const offered = order({ handover_offered: true })
    const { rerender } = show({ ...HAND_OVER, pending: true, linesBlock: 'saving' }, offered)
    const button = () => bar().getByRole('button', { name: detail.handOver.action })
    expect(button()).toBeDisabled()

    rerender(tree(HAND_OVER, offered))
    fireEvent.click(button())
    expect(runHandOver).toHaveBeenCalledOnce()
  })

  it('WHEN only "Kassieren" is blocked THEN the bar says why and the invoice stays possible', () => {
    const reason = detail.checkout.reason.parts
    show({ ...CHECKOUT, checkout: checkoutStep(reason) })
    const button = bar().getByRole('button', { name: detail.checkout.action })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(reason)
    expect(bar().getByText(reason)).toBeInTheDocument()
    expect(bar().getByRole('button', { name: detail.createInvoice })).toBeEnabled()
  })

  it.each([
    ['customer', 'createInvoice', { customer: { type: 'PRIVATE', block_level: 'INVOICING' } }, true],
    ['customer (all)', 'createInvoice', { customer: { type: 'PRIVATE', block_level: 'ALL' } }, true],
    ['payer', 'openInvoiceDraft', { bill_to_customer: { block_level: 'INVOICING' }, invoice: { id: 'inv-1', status: 'DRAFT' } }, true],
    ['customer, but not the payer,', 'createInvoice', { customer: { type: 'PRIVATE', block_level: 'ALL' }, bill_to_customer: { block_level: 'NONE' } }, false],
  ] as const)('WHEN the %s is blocked and the step is %s THEN the draft stays possible, with a warning: %s', (_name, kind, overrides, warned) => {
    show({ next: { main: kind, beside: null, reason: null } }, order(overrides))
    const button = main().querySelector('button')
    expect(button).toBeEnabled()
    expect(bar().queryByText(detail.createInvoiceBlocked) !== null).toBe(warned)
    if (warned) expect(button).toHaveAccessibleDescription(detail.createInvoiceBlocked)
    else expect(button).not.toHaveAccessibleDescription()
  })

  it.each([
    ['main', { next: { main: 'advance', beside: null, reason: null } }],
    ['quiet', ADVANCE],
  ] as [string, Situation][])('WHEN the %s button moves the order over the credit limit THEN it asks for a reason and goes on with it', async (_name, situation) => {
    const refused = { status: 409, data: { code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED', params: { limit: 1500, used: 900, documentAmount: 2000, currency: 'EUR' } } }
    advance.mockRejectedValueOnce(Object.assign(new Error('over'), refused)).mockResolvedValueOnce('so-1')
    show(situation)
    fireEvent.click(bar().getByRole('button', { name: detail.advance.start }))
    const dialog = await screen.findByTestId('credit-limit-dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Stammkunde' } })
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.orders.creditLimit.submit }))
    await waitFor(() => expect(advance).toHaveBeenLastCalledWith({ orderId: 'so-1', status: 'IN_PROGRESS', creditLimitReason: 'Stammkunde' }))
    expect(advance).toHaveBeenCalledTimes(2)
  })
})
