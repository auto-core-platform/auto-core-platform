import { describe, expect, it } from 'vitest'
import type { Invoice, InvoiceItem } from '@/api/types'
import { calculateTotalSavings, summarizeInvoiceLine } from './invoice-detail-lines'

const item = (overrides: Partial<InvoiceItem>): InvoiceItem =>
  ({
    id: 'i1',
    description: 'Position',
    quantity: '1',
    unit_price: '10.00',
    tax_rate: 20,
    ...overrides,
  }) as InvoiceItem

describe('invoice-detail-lines (AUT-2632)', () => {
  it('shows the server net_amount and sums to 185.86 (RE-2026-0078 shape)', () => {
    const lines = [
      item({ id: 'a', quantity: '1.5', unit_price: '96.33', net_amount: '144.50' }),
      item({ id: 'b', quantity: '0.35', unit_price: '118.17', net_amount: '41.36' }),
    ].map(summarizeInvoiceLine)

    expect(lines.map((line) => line.netAfterDiscount)).toEqual([144.5, 41.36])
    expect(lines.reduce((sum, line) => sum + line.netAfterDiscount, 0)).toBeCloseTo(185.86, 2)
  })

  it('trusts the server amount over its own product', () => {
    expect(summarizeInvoiceLine(item({ net_amount: '99.99' })).netAfterDiscount).toBe(99.99)
  })

  it('falls back to the shared money calculation only without net_amount', () => {
    const summary = summarizeInvoiceLine(item({ quantity: '1.5', unit_price: '96.33' }))
    expect(summary.netAfterDiscount).toBe(144.5)
  })

  it('keeps smooth amounts exact', () => {
    expect(summarizeInvoiceLine(item({ quantity: '2', unit_price: '10.00' })).netAfterDiscount).toBe(20)
  })

  it('counts the global discount as the difference between line nets before and after it', () => {
    const lines = [
      item({ id: 'a', quantity: '2', unit_price: '50.00', net_amount: '80.00', line_discount_type: 'PERCENTAGE', line_discount_value: '10' }),
    ].map(summarizeInvoiceLine)
    const invoice = { global_discount_type: 'FLAT_AMOUNT', global_discount_value: '10.00' } as Invoice
    expect(calculateTotalSavings(invoice, lines)).toBe(20)
  })
})
