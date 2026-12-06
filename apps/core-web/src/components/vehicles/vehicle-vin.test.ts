import { describe, expect, it } from 'vitest'
import { isAcceptableVin, normalizeVin } from './vehicle-vin'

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
