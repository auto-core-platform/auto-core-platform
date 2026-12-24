import { describe, expect, it } from 'vitest'
import { parseCreditAmount } from './credit-amount'

describe('parseCreditAmount', () => {
    it.each([
        ['120', 120],
        ['120,50', 120.5],
        ['1.234,50', 1234.5],
        [' 99.9 ', 99.9],
    ])('reads %s', (text, value) => {
        expect(parseCreditAmount(text)).toBe(value)
    })

    it.each(['', '0', '-5', '1,234', 'abc'])('rejects %s', (text) => {
        expect(parseCreditAmount(text)).toBeNull()
    })
})
