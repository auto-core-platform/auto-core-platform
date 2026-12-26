import { describe, expect, it } from 'vitest'
import {
  serviceDateOf,
  laborStandardHours,
  stagedLaborPrice,
  stagedLaborQtyText,
} from './labor-resolution'

describe('serviceDateOf', () => {
  it('takes the local calendar day of the scheduled start', () => {
    expect(serviceDateOf(new Date(2027, 0, 15, 9, 30).toISOString())).toBe('2027-01-15')
  })

  it.each([null, undefined, '', 'not-a-date'])('is undefined for %s so the rate of today applies', (input) => {
    expect(serviceDateOf(input)).toBeUndefined()
  })
})

describe('fixed-price labor (AUT-4352)', () => {
  it('takes the fixed price and bills it once', () => {
    expect(stagedLaborPrice({ hourlyRate: 100, fixedPriceNet: 49 })).toEqual({ unitPrice: 49, isFixedPrice: true })
    expect(stagedLaborPrice({ hourlyRate: 100, fixedPriceNet: 0 })).toEqual({ unitPrice: 0, isFixedPrice: true })
    expect(stagedLaborPrice({ hourlyRate: 100 })).toEqual({ unitPrice: 100, isFixedPrice: false })
    expect(stagedLaborQtyText({ standardHours: 2.5, fixedPriceNet: 49 })).toBe('1')
    expect(stagedLaborQtyText({ standardHours: null, fixedPriceNet: 0 })).toBe('1')
  })

  it('counts the time of every unit of a fixed-price line', () => {
    expect(laborStandardHours({ laborOperationId: 'op-1', standardAw: 0.5, qty: 2, isFixedPrice: true })).toBe(1)
  })
})
