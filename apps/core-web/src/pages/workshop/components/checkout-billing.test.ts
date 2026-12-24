import { describe, expect, it } from 'vitest'
import type { Invoice, WorkshopTask } from '@/api/types'
import { billingLinesSignature, resolveCheckoutBilling } from './checkout-billing'

const orderTotals = { subtotal: 208.5, discountTotal: 0, net: 208.5, tax: 41.7, gross: 250.2 }
const lines = [
  { lineNet: 200, lineTaxRate: 20 },
  { lineNet: 8.5, lineTaxRate: 20 },
]
const preview = { percent: '3', net: '6.00', tax_rate: '20.00' }

const draft = (patch: Record<string, unknown> = {}) =>
  ({
    status: 'DRAFT',
    total_net: '214.50',
    total_tax: '42.90',
    total_gross: '257.40',
    items: [
      { quantity: '2', unit_price: '100.00', tax_rate: 20 },
      { quantity: '1', unit_price: '8.50', tax_rate: 20 },
      { quantity: '1', unit_price: '6.00', tax_rate: 20, is_shop_supplies: true },
    ],
    ...patch,
  }) as unknown as Invoice

const resolve = (patch: Partial<Parameters<typeof resolveCheckoutBilling>[0]>) =>
  resolveCheckoutBilling({ order: orderTotals, lines, invoice: null, preview, hasUnsavedDiscounts: false, ...patch })

const expected = {
  subtotal: 214.5,
  discountTotal: 0,
  net: 214.5,
  tax: 42.9,
  gross: 257.4,
  shopSupplies: { net: 6, taxRate: 20, percent: 3 },
}

describe('resolveCheckoutBilling (AUT-4048)', () => {
  it('adds the server surcharge to the totals before a draft exists', () => {
    expect(resolve({})).toEqual(expected)
  })

  it('keeps the rounding of a gross-priced line when it adds the surcharge', () => {
    const rounded = { ...orderTotals, gross: 250.19 }
    expect(resolve({ order: rounded })).toMatchObject({ net: 214.5, tax: 42.9, gross: 257.39 })
  })

  it('shows the same amounts from the draft', () => {
    expect(resolve({ invoice: draft() })).toEqual(expected)
  })

  it('takes the draft totals even when the order lines add up differently', () => {
    expect(resolve({ invoice: draft(), order: { ...orderTotals, net: 1, gross: 1 } }).gross).toBe(257.4)
  })

  it('adds the draft surcharge to the lines while discounts are not saved yet', () => {
    const discounted = { subtotal: 208.5, discountTotal: 20, net: 188.5, tax: 37.7, gross: 226.2 }
    expect(
      resolve({
        invoice: draft(),
        order: discounted,
        lines: [{ lineNet: 188.5, lineTaxRate: 20 }],
        hasUnsavedDiscounts: true,
      }),
    ).toMatchObject({ discountTotal: 20, net: 194.5, tax: 38.9, gross: 233.4 })
  })

  it('ignores local discount edits once the invoice is issued', () => {
    expect(resolve({ invoice: draft({ status: 'ISSUED' }), hasUnsavedDiscounts: true }).gross).toBe(257.4)
  })

  it('drops the percent when the settings no longer explain the draft amount', () => {
    expect(resolve({ invoice: draft(), preview: { ...preview, net: '10.00' } }).shopSupplies).toEqual({
      net: 6,
      taxRate: 20,
      percent: null,
    })
  })

  it('leaves the totals untouched without a surcharge', () => {
    expect(resolve({ preview: null })).toEqual({ ...orderTotals, shopSupplies: null })
    expect(resolve({ preview: undefined })).toEqual({ ...orderTotals, shopSupplies: null })
  })
})

describe('billingLinesSignature', () => {
  const tasks = (qty: number, taxRate = 20) =>
    [{ id: 't1', lineItems: [{ id: 'l1', type: 'LABOR', qty, unitPrice: 100, taxRate }] }] as unknown as WorkshopTask[]

  it('changes with a line and with pending edits', () => {
    expect(billingLinesSignature(tasks(1), 0)).not.toBe(billingLinesSignature(tasks(2), 0))
    expect(billingLinesSignature(tasks(1), 0)).not.toBe(billingLinesSignature(tasks(1, 10), 0))
    expect(billingLinesSignature(tasks(1), 0)).not.toBe(billingLinesSignature(tasks(1), 1))
    expect(billingLinesSignature(undefined, 0)).toBe('0|')
  })
})
