import { describe, expect, it } from 'vitest'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import { checkoutVatBuckets } from './checkout-vat'

const group = (lines: Array<[number, number]>) =>
  ({ lines: lines.map(([lineNet, lineTaxRate]) => ({ lineNet, lineTaxRate })) }) as unknown as GroupedCheckoutTask

describe('checkoutVatBuckets', () => {
  it('sums the VAT per rate, rate ascending', () => {
    expect(checkoutVatBuckets([group([[100, 20], [50, 10]]), group([[50, 20]])], 35)).toEqual([
      { rate: 10, tax: 5 },
      { rate: 20, tax: 30 },
    ])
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
