import { describe, expect, it } from 'vitest'
import { createHttpError } from '@/lib/error-utils'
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
    it('puts a taken name at the name field, with the existing name', () => {
        const error = createHttpError('x', 409, { code: 'BRAND_NAME_EXISTS', existingName: 'Cupra' })
        const errors = brandSaveErrors(error, 'Fallback')

        expect(errors.form).toBeUndefined()
        expect(errors.name).toContain('Cupra')
    })

    it('keeps other failures on the form', () => {
        const error = createHttpError('x', 500, { code: 'HTTP_500' })

        expect(brandSaveErrors(error, 'Fallback').name).toBeUndefined()
        expect(brandSaveErrors(error, 'Fallback').form).toBeTruthy()
    })
})
