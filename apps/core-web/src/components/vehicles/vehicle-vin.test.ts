import { describe, expect, it } from 'vitest'
import { isAcceptableVin, normalizeVin, validateVin, vinProblem } from './vehicle-vin'

describe('vehicle VIN helpers', () => {
    it('normalizes spacing, hyphens and case', () => {
        expect(normalizeVin('wvw zzz 1kz 8w 123456')).toBe('WVWZZZ1KZ8W123456')
    })

    it('accepts empty and valid VINs', () => {
        expect(isAcceptableVin('')).toBe(true)
        expect(isAcceptableVin('wvw zzz 1kz 8w 123456')).toBe(true)
    })

    it.each(['123', 'WVWZZZ1KZIOQ12345', 'WVWZZZ1KZ8W1234567'])('rejects %s', (vin) => {
        expect(isAcceptableVin(vin)).toBe(false)
    })
})

describe('vinProblem', () => {
    it('is null for empty and valid VINs', () => {
        expect(vinProblem('')).toBeNull()
        expect(vinProblem('wvw zzz 1kz 8w 123456')).toBeNull()
    })

    it.each(['123', 'WVWZZZ1KZ8W1234567'])('reports length for %s', (vin) => {
        expect(vinProblem(vin)).toBe('length')
    })

    it.each(['WVWZZZ1KZAWOIQ001', 'WVWZZZ1KZ8W12345!'])('reports charset for the 17-character %s', (vin) => {
        expect(vinProblem(vin)).toBe('charset')
    })

    it('never reports length for a VIN of the right length', () => {
        expect(vinProblem('IIIIIIIIIIIIIIIII')).not.toBe('length')
    })
})

describe('validateVin', () => {
    const t = (key: string) => key
    it('passes valid, empty and unchanged stored VINs', () => {
        expect(validateVin('WVWZZZ1KZ8W123456', null, t)).toBe(true)
        expect(validateVin('', null, t)).toBe(true)
        expect(validateVin('legacy', 'LEGACY', t)).toBe(true)
    })

    it('names the problem', () => {
        expect(validateVin('123', null, t)).toBe('vehicles:dialog.vinLength')
        expect(validateVin('WVWZZZ1KZAWOIQ001', null, t)).toBe('vehicles:dialog.vinCharset')
    })
})
