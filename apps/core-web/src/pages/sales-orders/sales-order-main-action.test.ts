import { describe, expect, it } from 'vitest'
import { lineState, orderSupply, type LineStateInput } from './sales-order-line-state'
import { salesOrderAmountDue, salesOrderMainAction, type SalesOrderSituation } from './sales-order-main-action'

const ALL = { update: true, invoice: true, purchase: true, openSupplierOrder: true, takePayment: true }

const situation = (overrides: Partial<SalesOrderSituation> = {}): SalesOrderSituation => ({
  status: 'CONFIRMED',
  invoiceStatus: null,
  outstanding: null,
  hasItems: true,
  downPaymentOpen: false,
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
    ['supply still loading', { supply: 'loading' }, null, null, null],
    ['invoice draft', { invoiceStatus: 'DRAFT', supply: 'missing' }, 'openInvoiceDraft', null, null],
    ['invoiced and open', { status: 'INVOICED', invoiceStatus: 'ISSUED', outstanding: 12.5 }, 'recordPayment', null, null],
    ['invoiced and paid', { status: 'INVOICED', invoiceStatus: 'PAID', outstanding: 0 }, null, null, 'settled'],
    ['invoiced, amount unknown', { status: 'INVOICED', invoiceStatus: 'ISSUED' }, null, null, null],
    ['cancelled', { status: 'CANCELLED', supply: 'missing' }, null, null, null],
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
    lineState({ hasPart: true, quantity: 4, picked: 0, short: 0, onOrder: 0, ...overrides })

  it('WHEN the site can cover the part THEN it is only not ready yet', () => {
    expect(line()).toEqual({ kind: 'waiting' })
    expect(line({ picked: 1 })).toEqual({ kind: 'partly', picked: 1 })
    expect(line({ picked: 4 })).toEqual({ kind: 'ready' })
  })

  it('WHEN neither stock nor a supplier covers the part THEN it is missing', () => {
    expect(line({ short: 3 })).toEqual({ kind: 'missing', missing: 3 })
    expect(line({ short: 3, onOrder: 1, counter: { state: 'ORDERED' } })).toEqual({ kind: 'missing', missing: 2 })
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
    ).toEqual({ kind: 'ordered', expected: '2027-01-08', late: true })
  })

  it('WHEN the line has no part THEN there is nothing to say', () => {
    expect(line({ hasPart: false })).toEqual({ kind: 'none' })
  })

  it('WHEN lines differ THEN the one furthest from the counter decides for the order', () => {
    const ordered = { kind: 'ordered', expected: null, late: false } as const
    expect(orderSupply([{ kind: 'ready' }, { kind: 'none' }])).toEqual({ kind: 'available' })
    expect(orderSupply([{ kind: 'ready' }, ordered])).toEqual({ kind: 'ordered', expected: null, late: false })
    expect(orderSupply([ordered, { kind: 'prepared' }])).toEqual({ kind: 'prepared' })
    expect(orderSupply([{ kind: 'prepared' }, { kind: 'missing', missing: 1 }])).toEqual({ kind: 'missing' })
  })
})

describe('salesOrderAmountDue (AUT-4741)', () => {
  it('WHEN a down payment was paid THEN it lowers the amount, one only asked for does not', () => {
    const payments = [
      { status: 'PAID', gross: '50.00' },
      { status: 'OPEN', gross: '20.00' },
      { status: 'CANCELLED', gross: '99.00' },
    ]
    expect(salesOrderAmountDue(181, payments, null)).toEqual({ paid: 50, requested: 20, due: 131 })
    expect(salesOrderAmountDue(181, payments, 100)).toMatchObject({ due: 100 })
    expect(salesOrderAmountDue(40, payments, null)).toMatchObject({ due: -10 })
  })
})
