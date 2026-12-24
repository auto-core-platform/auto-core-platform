import { describe, expect, it } from 'vitest'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import type { Invoice } from '@/api/types'
import { checkoutVatBuckets, fixedInvoiceTotals } from './checkout-vat'

const group = (lines: Array<[number, number]>) =>
  ({ lines: lines.map(([lineNet, lineTaxRate]) => ({ lineNet, lineTaxRate })) }) as unknown as GroupedCheckoutTask

describe('checkoutVatBuckets', () => {
  it('sums the VAT per rate, rate ascending', () => {
    expect(checkoutVatBuckets([group([[100, 20], [50, 10]]), group([[50, 20]])], 35)).toEqual([
      { rate: 10, tax: 5 },
      { rate: 20, tax: 30 },
    ])
  })

  it('counts the shop supplies surcharge into its rate (AUT-4048)', () => {
    expect(checkoutVatBuckets([group([[208.5, 20]])], 42.9, { net: 6, taxRate: 20 })).toEqual([{ rate: 20, tax: 42.9 }])
  })

  it('returns one bucket for a single rate', () => {
    expect(checkoutVatBuckets([group([[100, 20]])], 20)).toEqual([{ rate: 20, tax: 20 }])
  })

  it('returns null without taxed lines', () => {
    expect(checkoutVatBuckets([group([[100, 0]])], 0)).toBeNull()
    expect(checkoutVatBuckets([], 0)).toBeNull()
  })

  it('returns null when the rounded buckets do not add up to the invoice VAT', () => {
    expect(checkoutVatBuckets([group([[0.025, 20], [0.05, 10]])], 0.01)).toBeNull()
  })
})

describe('fixedInvoiceTotals (AUT-2632)', () => {
  const issued = {
    status: 'ISSUED',
    total_net: '185.86',
    total_tax: '37.17',
    total_gross: '223.03',
    tax_breakdown: [{ rate: '20.00', net: '185.86', tax: '37.17', gross: '223.03' }],
  } as unknown as Invoice

  it('takes net, VAT per rate and gross of an issued invoice from the server', () => {
    expect(fixedInvoiceTotals(issued)).toEqual({ net: 185.86, tax: 37.17, gross: 223.03, vat: [{ rate: 20, tax: 37.17 }] })
  })

  it('keeps the live checkout totals for a draft or no invoice', () => {
    expect(fixedInvoiceTotals({ ...issued, status: 'DRAFT' } as Invoice)).toBeNull()
    expect(fixedInvoiceTotals(null)).toBeNull()
  })

  it('has no VAT split without a tax breakdown', () => {
    expect(fixedInvoiceTotals({ ...issued, tax_breakdown: undefined } as Invoice)?.vat).toBeNull()
  })
})
