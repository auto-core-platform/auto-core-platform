import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INVOICE_TAX_RATES,
  invoiceLineErrors,
  invoiceLineHasError,
  invoiceTaxRateInvalid,
  invoiceTaxRateOptions,
  invoiceTotalIsNegative,
} from './invoice-line-validation'

describe('invoice line validation', () => {
  it('flags whitespace descriptions and quantity <= 0', () => {
    expect(invoiceLineErrors({ description: '  ', quantity: 1 })).toEqual({ description: true, quantity: false, price: false })
    expect(invoiceLineErrors({ description: 'A', quantity: -2 })).toEqual({ description: false, quantity: true, price: false })
    expect(invoiceLineErrors({ description: 'A', quantity: 0 }).quantity).toBe(true)
    expect(invoiceLineHasError({ description: 'A', quantity: 1 })).toBe(false)
    expect(invoiceLineHasError({ description: 'A', quantity: 1, unit_price: -5 })).toBe(false)
    expect(invoiceLineHasError({ description: 'A', quantity: 1, unit_price: Number.NaN })).toBe(true)
  })

  it.each([
    ['one line below zero', [-50], null, true],
    ['a deduction smaller than the other line', [-50, 80], null, false],
    ['lines that cancel each other out', [276.78, 20.08, -296.86], null, false],
    ['one cent below zero', [276.78, 20.07, -296.86], null, true],
    ['a discount on the whole invoice down to 0', [80], { type: 'PERCENTAGE' as const, value: 100 }, false],
    ['no line', [], null, false],
  ])('WHEN the draft has %s THEN the total is below zero: %#', (_case, prices, discount, isNegative) => {
    const lines = prices.map((unit_price) => ({ quantity: 1, unit_price, tax_rate: 20 }))
    expect(invoiceTotalIsNegative(lines, discount)).toBe(isNegative)
  })

  it('WHEN only the line discounts push the total below zero THEN it counts as below zero', () => {
    const lines = [
      { quantity: 1, unit_price: 100, tax_rate: 20, line_discount_type: 'PERCENTAGE' as const, line_discount_value: 50 },
      { quantity: 1, unit_price: -60, tax_rate: 20 },
    ]
    expect(invoiceTotalIsNegative(lines)).toBe(true)
    expect(invoiceTotalIsNegative(lines.map((line) => ({ ...line, line_discount_value: null })))).toBe(false)
  })

  it('validates against the rates of the legal entity and keeps a legacy rate visible', () => {
    const at = DEFAULT_INVOICE_TAX_RATES
    const de = [19, 7, 0]
    expect([20, 13, 10, 0].some((rate) => invoiceTaxRateInvalid(rate, at))).toBe(false)
    expect(invoiceTaxRateInvalid(33, at)).toBe(true)
    expect(invoiceTaxRateInvalid(19, at)).toBe(true)
    expect(invoiceTaxRateInvalid(19, de)).toBe(false)
    expect(invoiceTaxRateInvalid(13, de)).toBe(true)
    expect(invoiceTaxRateOptions(20, at)).toEqual([20, 13, 10, 0])
    expect(invoiceTaxRateOptions(33, at)).toEqual([20, 13, 10, 0, 33])
    expect(invoiceLineHasError({ description: 'A', quantity: 1, tax_rate: 33 })).toBe(true)
    expect(invoiceLineHasError({ description: 'A', quantity: 1, tax_rate: 13 })).toBe(false)
    expect(invoiceLineHasError({ description: 'A', quantity: 1, tax_rate: 19 }, de)).toBe(false)
    expect(invoiceLineHasError({ description: 'A', quantity: 1, tax_rate: 13 }, de)).toBe(true)
  })
})
