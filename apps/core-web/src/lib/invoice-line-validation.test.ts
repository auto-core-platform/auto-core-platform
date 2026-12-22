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

  it('detects a negative total only', () => {
    const line = { description: 'A', quantity: 1, tax_rate: 20 }
    expect(invoiceTotalIsNegative([{ ...line, unit_price: -50 }])).toBe(true)
    expect(invoiceTotalIsNegative([{ ...line, unit_price: -50 }, { ...line, unit_price: 80 }])).toBe(false)
    expect(invoiceTotalIsNegative([])).toBe(false)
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
