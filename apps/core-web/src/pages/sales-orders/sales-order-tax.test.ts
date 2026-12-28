import { describe, expect, it } from 'vitest'
import { allowedRatesFor, summarizeTax } from './sales-order-tax'

describe('summarizeTax', () => {
  it('adds nothing for a loaner fee discounted to nothing (AUT-4724)', () => {
    const atGross = { quantity: 3, unitPrice: 29.17, grossUnitPrice: 35 }
    expect(summarizeTax([{ net: 0, rate: 20, atGross }]).gross).toBe(0)
  })

  it('adds up a loaner fee at its gross price, as the invoice does (AUT-4724)', () => {
    // 35.00 gross at 20 % for 3 days: 87.51 net, billed as 105.00 and not as 87.51 + 17.50.
    const atGross = { quantity: 3, unitPrice: 29.17, grossUnitPrice: 35 }
    expect(summarizeTax([{ net: 87.51, rate: 20, atGross }])).toMatchObject({ net: 87.51, tax: 17.5, gross: 105 })
  })

  it('shows the invoice total the 100 % down payment takes, to the cent (AUT-4724)', () => {
    const nets = [135.88, 200.11, 1676.4, 151.26, 73.5, 6.5]
    expect(summarizeTax(nets.map((net) => ({ net, rate: 19 })))).toMatchObject({ net: 2243.65, tax: 426.29, gross: 2669.94 })
  })

  it('turns net 99,00 at 20 % into gross 118,80 like the invoice draft', () => {
    const summary = summarizeTax([
      { net: 36, rate: 20 },
      { net: 63, rate: 20 },
    ])
    expect(summary).toMatchObject({ net: 99, tax: 19.8, gross: 118.8, complete: true })
    expect(summary.buckets).toEqual([{ rate: 20, net: 99, tax: 19.8 }])
  })

  it('groups VAT per rate', () => {
    const summary = summarizeTax([
      { net: 100, rate: 20 },
      { net: 50, rate: 10 },
      { net: 10, rate: 0 },
    ])
    expect(summary.buckets.map((bucket) => bucket.rate)).toEqual([20, 10, 0])
    expect(summary).toMatchObject({ net: 160, tax: 25, gross: 185 })
  })

  it('flags lines without a rate as incomplete', () => {
    expect(summarizeTax([{ net: 10, rate: undefined }])).toMatchObject({ net: 10, complete: false })
  })

  it('rounds each line before grouping like the invoice draft', () => {
    expect(summarizeTax([{ net: 0.335, rate: 20 }, { net: 0.335, rate: 20 }]).net).toBe(0.68)
  })

  it('handles an empty order', () => {
    expect(summarizeTax([])).toMatchObject({ net: 0, tax: 0, gross: 0, complete: true })
  })
})

describe('allowedRatesFor', () => {
  it('infers the country list from a known rate', () => {
    expect(allowedRatesFor([undefined, 20])).toEqual([20, 13, 10, 0])
    expect(allowedRatesFor([7])).toEqual([19, 7, 0])
  })
  it.each([[[0, 20]], [[0, 7]]])('ignores 0 %% when inferring (%j)', (rates) => {
    expect(allowedRatesFor(rates)).toEqual(rates.includes(20) ? [20, 13, 10, 0] : [19, 7, 0])
  })
  it('is empty with only 0 % known', () => {
    expect(allowedRatesFor([0])).toEqual([])
  })
  it('is empty without a known rate', () => {
    expect(allowedRatesFor([undefined])).toEqual([])
  })
})
