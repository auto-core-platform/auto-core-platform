import { describe, expect, it } from 'vitest'
import { invoiceLineErrors, invoiceLineHasError, invoiceTotalIsNegative } from './invoice-line-validation'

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
})
