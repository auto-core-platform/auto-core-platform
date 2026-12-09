import { describe, expect, it } from 'vitest'
import {
  invoiceLineErrors,
  invoiceLineHasError,
  invoiceTaxRateInvalid,
  invoiceTaxRateOptions,
  invoiceTotalIsNegative,
} from './invoice-line-validation'

describe('invoice line validation', () => {
  it('flags whitespace descriptions and quantity <= 0', () => {
    expect(invoiceLineErrors({ description: '  ', quantity: 1 })).toEqual({ description: true, quantity: false })
    expect(invoiceLineErrors({ description: 'A', quantity: -2 })).toEqual({ description: false, quantity: true })
    expect(invoiceLineErrors({ description: 'A', quantity: 0 }).quantity).toBe(true)
    expect(invoiceLineHasError({ description: 'A', quantity: 1 })).toBe(false)
  })

  it('detects a negative total only', () => {
    const line = { description: 'A', quantity: 1, tax_rate: 20 }
    expect(invoiceTotalIsNegative([{ ...line, unit_price: -50 }])).toBe(true)
    expect(invoiceTotalIsNegative([{ ...line, unit_price: -50 }, { ...line, unit_price: 80 }])).toBe(false)
    expect(invoiceTotalIsNegative([])).toBe(false)
  })

  it('only allows the Austrian VAT rates and keeps a legacy rate visible', () => {
    expect([20, 13, 10, 0].some(invoiceTaxRateInvalid)).toBe(false)
    expect(invoiceTaxRateInvalid(33)).toBe(true)
    expect(invoiceTaxRateOptions(20)).toEqual([20, 13, 10, 0])
    expect(invoiceTaxRateOptions(33)).toEqual([20, 13, 10, 0, 33])
    expect(invoiceLineHasError({ description: 'A', quantity: 1, tax_rate: 33 })).toBe(true)
    expect(invoiceLineHasError({ description: 'A', quantity: 1, tax_rate: 13 })).toBe(false)
  })
})
