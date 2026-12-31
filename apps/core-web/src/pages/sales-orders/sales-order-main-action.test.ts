import { describe, expect, it } from 'vitest'
import { lineState, orderSupply, type LineStateInput } from './sales-order-line-state'
import { salesOrderAmountDue, salesOrderMainAction, withCheckout, type SalesOrderSituation } from './sales-order-main-action'

const ALL = { update: true, invoice: true, purchase: true, openSupplierOrder: true, takePayment: true }

const situation = (overrides: Partial<SalesOrderSituation> = {}): SalesOrderSituation => ({
  status: 'CONFIRMED',
  invoiceStatus: null,
  outstanding: 'none',
  loading: false,
  hasItems: true,
  downPaymentOpen: false,
  handoverOffered: false,
  supply: 'available',
  anyInStock: true,
  orderable: true,
  may: ALL,
  ...overrides,
})

describe('salesOrderMainAction (AUT-4741)', () => {
  it.each([
    ['open quote', { status: 'QUOTE' }, 'convertQuote', null, null],
    ['rejected quote', { status: 'QUOTE_REJECTED' }, null, null, null],
    ['draft, all in stock', { status: 'DRAFT' }, 'createInvoice', 'advance', null],
    ['draft, part missing', { status: 'DRAFT', supply: 'missing' }, 'confirmAndOrder', 'partialInvoice', null],
    ['no lines', { hasItems: false }, 'createInvoice', null, 'noItems'],
    ['confirmed, part missing', { supply: 'missing' }, 'orderParts', 'partialInvoice', null],
    ['confirmed, nothing in stock', { supply: 'missing', anyInStock: false }, 'orderParts', null, null],
    ['confirmed, missing but nothing to order', { supply: 'missing', orderable: false }, null, 'partialInvoice', 'partsMissing'],
    ['supplier order not sent', { supply: 'prepared' }, 'openSupplierOrder', 'partialInvoice', 'notSent'],
    ['parts on the way', { supply: 'ordered' }, null, 'partialInvoice', 'onTheWay'],
    ['all there', {}, 'createInvoice', null, null],
    ['all there, down payment open', { downPaymentOpen: true }, 'openDownPayment', null, 'downPaymentOpen'],
    ['part missing, down payment open', { supply: 'missing', downPaymentOpen: true }, 'orderParts', null, null],
    ['down payments or demand still loading', { loading: true }, null, null, null],
    ['parts status not loaded', { status: 'DRAFT', supply: 'unknown' }, null, 'partialInvoice', 'supplyUnknown'],
    ['supply still loading', { supply: 'loading' }, null, null, null],
    ['invoice draft', { invoiceStatus: 'DRAFT', supply: 'missing' }, 'openInvoiceDraft', null, null],
    ['invoiced and open', { status: 'INVOICED', invoiceStatus: 'ISSUED', outstanding: 12.5 }, 'recordPayment', null, null],
    ['invoiced and paid', { status: 'INVOICED', invoiceStatus: 'PAID', outstanding: 0 }, null, null, 'settled'],
    ['invoiced, amount unknown', { status: 'INVOICED', invoiceStatus: 'ISSUED', outstanding: 'unknown' }, null, null, null],
    ['invoiced, amount not loaded', { status: 'INVOICED', invoiceStatus: 'ISSUED', outstanding: 'failed' }, null, null, 'amountUnknown'],
    ['cancelled', { status: 'CANCELLED', supply: 'missing' }, null, null, null],
    ['all there, handover offered', { handoverOffered: true }, 'handOver', null, null],
    ['draft, handover offered', { status: 'DRAFT', handoverOffered: true }, 'handOver', 'advance', null],
    ['part missing, handover offered', { supply: 'missing', handoverOffered: true }, 'orderParts', 'partialInvoice', null],
    ['delivered', { status: 'DELIVERED', supply: 'missing' }, null, null, 'delivered'],
  ] as Array<[string, Partial<SalesOrderSituation>, string | null, string | null, string | null]>)(
    'WHEN %s THEN there is exactly one answer',
    (_name, overrides, main, beside, reason) => {
      expect(salesOrderMainAction(situation(overrides))).toEqual({ main, beside, reason })
    },
  )

  it('WHEN a right is missing THEN the step is replaced or explained', () => {
    const without = (right: keyof typeof ALL, overrides: Partial<SalesOrderSituation> = {}) =>
      salesOrderMainAction(situation({ ...overrides, may: { ...ALL, [right]: false } }))
    expect(without('invoice')).toEqual({ main: 'advance', beside: null, reason: null })
    expect(without('purchase', { status: 'DRAFT', supply: 'missing' })).toMatchObject({ main: 'advance', reason: 'partsMissing' })
    expect(without('purchase', { supply: 'missing' })).toMatchObject({ main: null, reason: 'partsMissing' })
    expect(without('invoice', { invoiceStatus: 'DRAFT' })).toMatchObject({ main: null, reason: 'draftElsewhere' })
    expect(without('takePayment', { status: 'INVOICED', invoiceStatus: 'ISSUED', outstanding: 5 })).toMatchObject({ main: null, reason: 'paymentOpen' })
  })
})

describe('lineState (AUT-4741)', () => {
  const line = (overrides: Partial<LineStateInput> = {}) =>
    lineState({ known: true, hasPart: true, quantity: 4, picked: 0, short: 0, onOrder: 0, ...overrides })

  it('WHEN the site can cover the part THEN it is only not ready yet', () => {
    expect(line()).toEqual({ kind: 'waiting' })
    expect(line({ picked: 1 })).toEqual({ kind: 'partly', picked: 1 })
    expect(line({ picked: 4 })).toEqual({ kind: 'ready' })
  })

  it('WHEN neither stock nor a supplier covers the part THEN it is missing', () => {
    expect(line({ short: 3 })).toEqual({ kind: 'missing', missing: 3 })
    expect(line({ short: 3, onOrder: 1, counter: { state: 'ORDERED' } })).toEqual({ kind: 'missing', missing: 2 })
  })

  it('WHEN stock or supplier orders are not loaded THEN nothing is called missing, what is set aside stays ready', () => {
    expect(line({ short: 3, known: false })).toEqual({ kind: 'unknown' })
    expect(line({ picked: 4, known: false })).toEqual({ kind: 'ready' })
    expect(orderSupply([{ kind: 'ready' }, { kind: 'unknown' }])).toEqual({ kind: 'unknown' })
  })

  it('WHEN quantities have decimals THEN the rest is rounded and never "0 missing"', () => {
    expect(line({ quantity: 0.3, picked: 0.1 + 0.2 })).toEqual({ kind: 'ready' })
    expect(line({ quantity: 1, short: 0.3, onOrder: 0.1 })).toEqual({ kind: 'missing', missing: 0.2 })
    expect(line({ quantity: 1, short: 0.3, onOrder: 0.3 - 1e-9 })).toEqual({ kind: 'waiting' })
  })

  it('WHEN the supplier order has not gone out THEN the part is not called ordered', () => {
    expect(line({ short: 4, onOrder: 4, counter: { state: 'PREPARED' } })).toEqual({ kind: 'prepared' })
    expect(
      line({
        short: 4,
        onOrder: 4,
        counter: { state: 'ORDERED' },
        orders: [
          { expectedDate: '2027-01-08', overdue: false },
          { expectedDate: '2027-01-05', overdue: true },
        ],
      }),
    ).toEqual({ kind: 'ordered', expected: '2027-01-08', overdueSince: '2027-01-05' })
  })

  it('WHEN the deliveries are not loaded THEN the day is unknown, not missing', () => {
    const ordered = { short: 4, onOrder: 4, counter: { state: 'ORDERED' as const } }
    expect(line(ordered)).toEqual({ kind: 'ordered', expected: undefined, overdueSince: null })
    const withoutDay = line({ ...ordered, orders: [{ expectedDate: null, overdue: false }] })
    expect(withoutDay).toEqual({ kind: 'ordered', expected: null, overdueSince: null })
    expect(orderSupply([withoutDay, line(ordered)])).toHaveProperty('expected', undefined)
  })

  it('WHEN the line has no part THEN there is nothing to say', () => {
    expect(line({ hasPart: false })).toEqual({ kind: 'none' })
  })

  it('WHEN lines differ THEN the one furthest from the counter decides for the order', () => {
    const ordered = { kind: 'ordered', expected: null, overdueSince: null } as const
    expect(orderSupply([{ kind: 'ready' }, { kind: 'none' }])).toEqual({ kind: 'available' })
    expect(orderSupply([{ kind: 'ready' }, ordered])).toEqual({ kind: 'ordered', expected: null, overdueSince: null })
    expect(
      orderSupply([ordered, { ...ordered, expected: '2027-01-20', overdueSince: '2027-01-05' }, { ...ordered, overdueSince: '2027-01-03' }]),
    ).toEqual({ kind: 'ordered', expected: null, overdueSince: '2027-01-03' })
    expect(orderSupply([ordered, { kind: 'prepared' }])).toEqual({ kind: 'prepared' })
    expect(orderSupply([{ kind: 'prepared' }, { kind: 'missing', missing: 1 }])).toEqual({ kind: 'missing' })
  })
})

describe('salesOrderAmountDue (AUT-4741)', () => {
  it('WHEN a down payment was paid THEN it lowers the amount, one only asked for does not', () => {
    const payments = [
      { status: 'PAID', gross: '50.00', paid: '50.00' },
      { status: 'OPEN', gross: '20.00', paid: '0.00' },
      { status: 'CANCELLED', gross: '99.00', paid: '99.00' },
    ]
    expect(salesOrderAmountDue(181, payments, 'none')).toEqual({ paid: 50, requested: 20, due: 131 })
    expect(salesOrderAmountDue(181, payments, 100)).toMatchObject({ due: 100 })
    expect(salesOrderAmountDue(40, payments, 'none')).toMatchObject({ due: -10 })
  })

  it('WHEN a down payment is partly paid THEN the money received counts and the rest stays open', () => {
    const payments = [{ status: 'OPEN', gross: '500.00', paid: '200.00' }]
    expect(salesOrderAmountDue(1000, payments, 'none')).toEqual({ paid: 200, requested: 300, due: 800 })
  })

  it('WHEN an older server does not name the money received THEN an open down payment lowers nothing', () => {
    expect(salesOrderAmountDue(1000, [{ status: 'OPEN', gross: '500.00' }], 'none')).toEqual({ paid: 0, requested: 500, due: 1000 })
  })

  it.each(['unknown', 'failed'] as const)('WHEN the open amount of the invoice is %s THEN no amount is claimed', (outstanding) => {
    expect(salesOrderAmountDue(1000, [{ status: 'DEDUCTED', gross: '500.00', paid: '500.00' }], outstanding).due).toBeNull()
  })

  it('does not take a down payment off again that an earlier invoice already deducted', () => {
    const deducted = { status: 'DEDUCTED', gross: '500.00', paid: '500.00' }
    expect(salesOrderAmountDue(200, [deducted], 'none')).toEqual({ paid: 0, requested: 0, due: 200 })
    expect(salesOrderAmountDue(200, [deducted, { status: 'PAID', gross: '50.00' }], 'none')).toMatchObject({ paid: 50, due: 150 })
    expect(salesOrderAmountDue(1000, [deducted], 500)).toMatchObject({ paid: 500, due: 500 })
  })
})

describe('withCheckout (AUT-4731)', () => {
  const step = (main: Parameters<typeof withCheckout>[0]['main']) => ({ main, beside: null, reason: null })
  const ready = { loading: false, offered: true, walkIn: true, reason: null }

  it.each(['createInvoice', 'openInvoiceDraft', 'recordPayment'] as const)(
    'WHEN the step is %s THEN a walk-in customer pays at once and others get the button beside it',
    (main) => {
      expect(withCheckout(step(main), ready)).toEqual(step('checkout'))
      expect(withCheckout(step(main), { ...ready, walkIn: false })).toEqual({ ...step(main), beside: 'checkout' })
    },
  )

  it('WHEN the handover is offered THEN "Kassieren" stays beside it (AUT-4530)', () => {
    const handOver = salesOrderMainAction(situation({ handoverOffered: true }))
    expect(withCheckout(handOver, { ...ready, walkIn: false })).toEqual({ main: 'handOver', beside: 'checkout', reason: null })
  })

  it.each(['orderParts', 'openDownPayment', 'openSupplierOrder', null] as const)('WHEN the step is %s THEN it stays', (main) => {
    expect(withCheckout(step(main), ready)).toEqual(step(main))
  })

  it('WHEN it cannot run THEN the invoice stays the main action', () => {
    expect(withCheckout(step('createInvoice'), { ...ready, reason: 'Keine Kasse' })).toEqual({ ...step('createInvoice'), beside: 'checkout' })
    expect(withCheckout(step('createInvoice'), { ...ready, offered: false })).toEqual(step('createInvoice'))
  })

  it('WHEN it is still loading THEN only the walk-in customer waits for the button', () => {
    const loading = { ...ready, loading: true, offered: false }
    expect(withCheckout(step('createInvoice'), loading)).toEqual(step(null))
    expect(withCheckout(step('createInvoice'), { ...loading, walkIn: false })).toEqual(step('createInvoice'))
  })
})
