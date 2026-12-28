import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SalesOrder } from '@/api/types'
import { accessForRole } from '@/access/test-access'
import { deSales } from '@/test/de-sales'
import { summarizeTax } from './sales-order-tax'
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
  outstanding: null,
  preparedOrderId: null,
  openDownPaymentId: null,
  pending: false,
  onCreateInvoice: vi.fn(),
  onCreatePartialInvoice: vi.fn(),
  onOrderParts,
  onConfirmAndOrder: vi.fn(),
  ...overrides,
})

/** 100 net, 20 % VAT: 120 gross. */
const show = (actions: Partial<SalesOrderBarActions> = {}, value = order(), beside?: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        {beside}
        <SalesOrderTotalsBar
          order={value}
          totals={{ summary: summarizeTax([{ net: 100, rate: 20 }]), subtotal: 100, discount: 0 }}
          actions={barActions(actions)}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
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

  it('WHEN one down payment is paid and one is open THEN only the paid one lowers the amount to pay', () => {
    payments.rows = [{ status: 'PAID', gross: '50.00' }, { status: 'OPEN', gross: '20.00' }]
    show()
    expect(screen.getByTestId('order-total-down-payment')).toHaveTextContent('−€ 50,00')
    expect(screen.getByTestId('order-total-down-payment-open')).toHaveTextContent('€ 20,00')
    expect(screen.getByTestId('order-total-due')).toHaveTextContent(`${deSales.orders.totals.due}€ 70,00`)
  })

  it('WHEN more was paid than the order is worth THEN it is a credit, not a negative amount', () => {
    payments.rows = [{ status: 'PAID', gross: '150.00' }]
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
    [{ kind: 'ordered', expected: '2026-10-08', late: false }, /^Teile kommen Do\.?, 08\.10\.?$/],
    [{ kind: 'ordered', expected: '2026-10-08', late: true }, /^Lieferung überfällig seit Do\.?, 08\.10\.?$/],
    [{ kind: 'ordered', expected: null, late: false }, /^Teile sind bestellt, kein Termin$/],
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

  it('WHEN edits are still being saved THEN the main action waits', () => {
    show({ ...ORDER_PARTS, pending: true })
    expect(main().querySelector('button')).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(onOrderParts).not.toHaveBeenCalled()
  })
})
