import { describe, expect, it } from 'vitest'
import { hasUnpricedLine, needsUnitPrice } from './invoice-line-price'

describe('invoice line price (AUT-2327)', () => {
  it('requires a typed price for a line whose order line had no price', () => {
    expect(needsUnitPrice({ unitPrice: 0, priceMissing: true })).toBe(true)
    expect(needsUnitPrice({ unitPrice: 12, priceMissing: true })).toBe(false)
  })

  it('does not block other lines, also not at price 0', () => {
    expect(hasUnpricedLine([{ unitPrice: 0 }, { unitPrice: 5 }])).toBe(false)
    expect(hasUnpricedLine([{ unitPrice: 5 }, { unitPrice: 0, priceMissing: true }])).toBe(true)
  })
})
