import { describe, expect, it } from 'vitest'
import { STANDARD_TAX_RATES, isInvalidTaxRate, parseTaxRateInput } from './revenue-group-tax-rate'

describe('parseTaxRateInput', () => {
    it('accepts comma and dot input', () => {
        expect(parseTaxRateInput('20,5')).toBe(20.5)
        expect(parseTaxRateInput('20.5')).toBe(20.5)
        expect(parseTaxRateInput('0')).toBe(0)
        expect(parseTaxRateInput('100')).toBe(100)
    })
    it('rejects negative, >100, >2 decimals and garbage', () => {
        for (const raw of ['-5', '150', '205', '12345', '10,123', '', 'abc']) {
            expect(parseTaxRateInput(raw)).toBeNull()
        }
    })
})

describe('isInvalidTaxRate', () => {
    it('flags stored rates outside 0–100', () => {
        expect(isInvalidTaxRate(-5)).toBe(true)
        expect(isInvalidTaxRate('150.00')).toBe(true)
        expect(isInvalidTaxRate('20.00')).toBe(false)
        expect(isInvalidTaxRate(0)).toBe(false)
    })
})

describe('STANDARD_TAX_RATES', () => {
    it('lists the AT and DE standard rates, 20 % first', () => {
        expect([...STANDARD_TAX_RATES]).toEqual(['20', '19', '13', '10', '7', '0'])
    })
})
