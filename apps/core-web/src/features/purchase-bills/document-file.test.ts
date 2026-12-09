import { describe, expect, it } from 'vitest'
import { PURCHASE_DOCUMENT_MAX_BYTES, validatePurchaseDocumentFile } from './document-file'

describe('validatePurchaseDocumentFile (AUT-1538)', () => {
    it.each(['application/pdf', 'image/jpeg', 'image/png'])('accepts %s', (type) => {
        expect(validatePurchaseDocumentFile({ type, size: 1024 })).toBeNull()
    })

    it('refuses other types', () => {
        expect(validatePurchaseDocumentFile({ type: 'application/zip', size: 10 })).toBe('invalidType')
        expect(validatePurchaseDocumentFile({ type: '', size: 10, name: 'scan.zip' })).toBe('invalidType')
        expect(validatePurchaseDocumentFile({ type: '', size: 10 })).toBe('invalidType')
    })

    it('falls back to the extension when the system reports no MIME type', () => {
        expect(validatePurchaseDocumentFile({ type: '', size: 10, name: 'Beleg.JPG' })).toBeNull()
        expect(validatePurchaseDocumentFile({ type: '', size: 10, name: 'scan.png' })).toBeNull()
    })

    it('refuses files over 10 MB', () => {
        expect(validatePurchaseDocumentFile({ type: 'image/png', size: PURCHASE_DOCUMENT_MAX_BYTES + 1 })).toBe('tooLarge')
        expect(validatePurchaseDocumentFile({ type: 'image/png', size: PURCHASE_DOCUMENT_MAX_BYTES })).toBeNull()
    })
})
