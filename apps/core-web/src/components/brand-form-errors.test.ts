import { describe, expect, it } from 'vitest'
import { createHttpError, getErrorMessage } from '@/lib/error-utils'
import { brandSaveErrors, isValidLogoUrl } from './brand-form-errors'

describe('isValidLogoUrl', () => {
    it.each(['', '  ', 'https://example.com/logo.png', 'http://example.com'])('accepts %j', (value) => {
        expect(isValidLogoUrl(value)).toBe(true)
    })

    it.each(['kein-link', 'ftp://example.com/a.png', 'javascript:alert(1)'])('rejects %j', (value) => {
        expect(isValidLogoUrl(value)).toBe(false)
    })
})

describe('brandSaveErrors', () => {
    it('keeps other failures on the form', () => {
        const error = createHttpError('x', 500, { code: 'HTTP_500' })

        expect(brandSaveErrors(error, 'Fallback').name).toBeUndefined()
        expect(brandSaveErrors(error, 'Fallback').form).toBe(getErrorMessage(error, 'Fallback'))
    })
})
