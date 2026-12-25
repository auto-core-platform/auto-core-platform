import { describe, expect, it } from 'vitest'

import { isSameInput } from './changed-input'

describe('isSameInput', () => {
    it('treats every empty value as the same', () => {
        expect(isSameInput({ a: '', b: false, c: {} }, { a: null, b: undefined })).toBe(true)
    })

    it('treats a number and its text as the same', () => {
        expect(isSameInput({ year: '2020' }, { year: 2020 })).toBe(true)
    })

    it.each([
        ['typed text', { name: 'Anna' }, { name: '' }],
        ['cleared text', { name: '' }, { name: 'Anna' }],
        ['a ticked box', { ok: true }, { ok: false }],
        ['a nested value', { custom_fields: { key: 'x' } }, {}],
        ['a zero', { days: 0 }, { days: null }],
    ])('sees %s as a change', (_name, current, initial) => {
        expect(isSameInput(current, initial)).toBe(false)
    })
})
