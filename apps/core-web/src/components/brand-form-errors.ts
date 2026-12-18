import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

const BRAND_NAME_EXISTS = 'BRAND_NAME_EXISTS'

export type BrandFormErrors = {
    name?: string
    logoUrl?: string
    types?: string
    form?: string
}

/** An empty logo URL is fine; otherwise it must be an absolute http(s) address. */
export function isValidLogoUrl(value: string): boolean {
    const trimmed = value.trim()
    if (trimmed === '') return true
    try {
        const { protocol } = new URL(trimmed)
        return protocol === 'http:' || protocol === 'https:'
    } catch {
        return false
    }
}

/** Puts a failed save at the field it belongs to: a taken name at the name field, anything else on the form. */
export function brandSaveErrors(error: unknown, fallback: string): BrandFormErrors {
    const message = getErrorMessage(error, fallback)
    return getErrorCode(error) === BRAND_NAME_EXISTS ? { name: message } : { form: message }
}
