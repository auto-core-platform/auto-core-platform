import { describe, expect, it } from 'vitest'
import { isInvalidTaxRate, taxRatesForCountries } from './revenue-group-tax-rate'

describe('isInvalidTaxRate', () => {
    it('flags rates outside 0–100 or with more than 2 decimals', () => {
        expect(isInvalidTaxRate(-5)).toBe(true)
        expect(isInvalidTaxRate('150.00')).toBe(true)
        expect(isInvalidTaxRate('20.00')).toBe(false)
        expect(isInvalidTaxRate(0)).toBe(false)
    })
})

describe('taxRatesForCountries', () => {
    it('offers the AT rates for an AT tenant', () => {
        expect(taxRatesForCountries(['AT'])).toEqual(['20', '13', '10', '0'])
    })
    it('offers the DE rates for a DE tenant', () => {
        expect(taxRatesForCountries(['DE', 'DE'])).toEqual(['19', '7', '0'])
    })
    it('offers the union for AT and DE', () => {
        expect(taxRatesForCountries(['AT', 'DE'])).toEqual(['20', '19', '13', '10', '7', '0'])
    })
    it('falls back to the union while the countries are unknown', () => {
        expect(taxRatesForCountries(undefined)).toEqual(['20', '19', '13', '10', '7', '0'])
        expect(taxRatesForCountries([])).toEqual(['20', '19', '13', '10', '7', '0'])
    })
})
