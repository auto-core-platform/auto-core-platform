import { describe, expect, it } from 'vitest'
import { getPriceDeviation, summarizePriceDeviations } from './price-deviation'
import type { BillLine } from './types'

const line = (unitCost: number, orderUnitCost: number | undefined, quantity = 1): BillLine => ({
  tempId: `${unitCost}-${quantity}`,
  source: 'receipt',
  description: 'Part',
  quantity,
  unitCost,
  orderUnitCost,
  taxRate: 20,
  taxCode: 'DOMESTIC',
})

describe('getPriceDeviation', () => {
  it('reports amount and percent for 17.00 -> 18.50', () => {
    const deviation = getPriceDeviation(line(18.5, 17))
    expect(deviation?.delta).toBe(1.5)
    expect(deviation?.percent).toBeCloseTo(8.82, 2)
  })

  it('reports cheaper lines with a negative delta', () => {
    expect(getPriceDeviation(line(16, 17))?.delta).toBe(-1)
  })

  it('returns null for equal prices, float noise and lines without order price', () => {
    expect(getPriceDeviation(line(17, 17))).toBeNull()
    expect(getPriceDeviation(line(0.1 + 0.2, 0.3))).toBeNull()
    expect(getPriceDeviation(line(18.5, undefined))).toBeNull()
  })

  it('has no percent when the order price is 0', () => {
    expect(getPriceDeviation(line(2, 0))).toMatchObject({ delta: 2, percent: null })
  })
})

describe('summarizePriceDeviations', () => {
  it('counts only more expensive lines and sums quantity x delta', () => {
    expect(
      summarizePriceDeviations([line(18.5, 17, 4), line(11, 10, 3), line(9, 10), line(5, 5)]),
    ).toEqual({ count: 2, total: 9, cheaperCount: 1, cheaperTotal: -1 })
  })

  it('sums cheaper lines separately as a negative total', () => {
    expect(summarizePriceDeviations([line(16, 17, 4), line(9, 10, 2)])).toEqual({
      count: 0,
      total: 0,
      cheaperCount: 2,
      cheaperTotal: -6,
    })
  })

  it('is empty without deviations', () => {
    expect(summarizePriceDeviations([line(5, 5)])).toEqual({ count: 0, total: 0, cheaperCount: 0, cheaperTotal: 0 })
  })
})
