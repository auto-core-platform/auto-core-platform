import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SalesOrder } from '@/api/types'
import { accessForRole } from '@/access/test-access'
import { createSalesOrderCheckoutAction } from '@/features/actions/sales-order-row-actions'
import { i18n } from '@/lib/i18n'
import { deSales } from '@/test/de-sales'
import { summarizeTax } from './sales-order-tax'
import { registerOrderFlush } from './sales-order-edit-flush'
import { SalesOrderTotalsBar, type SalesOrderBarActions } from './SalesOrderTotalsBar'

const payments = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock('@/api/down-payments', () => ({ useDownPayments: () => ({ data: payments.rows }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const next = deSales.orders.detail.next
const order = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'so-1',
    status: 'CONFIRMED',
    customer: { type: 'PRIVATE', block_level: 'NONE' },
    bill_to_customer: null,
    items: [{ id: 'l1' }],
    invoice: null,
    ...overrides,
  }) as unknown as SalesOrder

const onOrderParts = vi.fn()
const barActions = (overrides: Partial<SalesOrderBarActions>): SalesOrderBarActions => ({
  next: { main: null, beside: null, reason: null },
  supply: { kind: 'available' },
  outstanding: 'none',
  preparedOrderId: null,
  checkout: { action: createSalesOrderCheckoutAction(i18n.getFixedT('de', 'sales')), record: { id: 'so-1' }, context: { run: vi.fn() }, reason: null },
  openDownPaymentId: null,
  pending: false,
  linesBlock: null,
  confirming: false,
  onCreateInvoice: vi.fn(),
  onCreatePartialInvoice: vi.fn(),
  onOrderParts,
  onConfirmAndOrder: vi.fn(),
  ...overrides,
})

/** 100 net, 20 % VAT: 120 gross. */
const client = new QueryClient()
const tree = (actions: Partial<SalesOrderBarActions> = {}, value = order(), beside?: React.ReactNode) => (
  <QueryClientProvider client={client}>
    <MemoryRouter>
      {beside}
      <SalesOrderTotalsBar
        order={value}
        totals={{ summary: summarizeTax([{ net: 100, rate: 20 }]), subtotal: 100, discount: 0 }}
        actions={barActions(actions)}
      />
    </MemoryRouter>
  </QueryClientProvider>
)
const show = (...args: Parameters<typeof tree>) => render(tree(...args))
const main = () => screen.getByTestId('sales-order-main-action')
const ORDER_PARTS = { next: { main: 'orderParts', beside: null, reason: null } } as const

describe('SalesOrderTotalsBar (AUT-4741)', () => {
  beforeEach(() => {
    payments.rows = []
    onOrderParts.mockReset()
  })
  afterEach(cleanup)

  it('WHEN nothing was paid THEN gross is the amount and no second one stands beside it', () => {
    show()
    expect(screen.getByTestId('order-total-gross')).toHaveTextContent('€ 120,00')
    expect(screen.queryByTestId('order-total-due')).not.toBeInTheDocument()
  })

  it.each([
    ['open', 120, 'Offen'],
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
    expect(main()).toBeEmptyDOMElement()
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
    const bar = (pending: boolean) => tree({ ...ORDER_PARTS, pending })
    const { rerender } = render(bar(true))
    await act(async () => void fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true }))
    expect(flush).toHaveBeenCalledTimes(1)
    expect(onOrderParts).not.toHaveBeenCalled()
    rerender(bar(false))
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
})
