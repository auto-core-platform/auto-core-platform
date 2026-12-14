import { describe, expect, it } from 'vitest'
import { isInvalidTaxRate, sortedRateOptions } from './revenue-group-tax-rate'

describe('isInvalidTaxRate', () => {
    it('flags rates outside 0–100 or with more than 2 decimals', () => {
        expect(isInvalidTaxRate(-5)).toBe(true)
        expect(isInvalidTaxRate('150.00')).toBe(true)
        expect(isInvalidTaxRate('20.00')).toBe(false)
        expect(isInvalidTaxRate(0)).toBe(false)
    })
})

describe('sortedRateOptions', () => {
    it('sorts the API rates highest first as strings', () => {
        expect(sortedRateOptions([0, 10, 13, 20])).toEqual(['20', '13', '10', '0'])
    })
    it('offers nothing until the rates are known', () => {
        expect(sortedRateOptions(undefined)).toEqual([])
    })
})
