import { describe, expect, it } from 'vitest'
import { addBillPages, moveBillPage, PURCHASE_DOCUMENT_MAX_BYTES, validatePurchaseDocumentFile } from './document-file'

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

describe('bill document pages (AUT-3268)', () => {
    const file = (name: string, type: string, size = 1) => {
        const made = new File(['x'], name, { type })
        Object.defineProperty(made, 'size', { value: size })
        return made
    }
    const jpg = (name: string) => file(name, 'image/jpeg')

    it('takes HEIC, also without a MIME type', () => {
        expect(addBillPages([], [file('a.heic', 'image/heic')])).toHaveProperty('pages')
        expect(addBillPages([], [file('IMG.HEIC', '')])).toHaveProperty('pages')
        expect(addBillPages([], [file('a.heif', 'image/heif')])).toHaveProperty('pages')
    })

    it('adds photos as further pages and lets a PDF replace them', () => {
        const [first, second] = [jpg('1.jpg'), jpg('2.jpg')]
        expect(addBillPages([first], [second])).toEqual({ pages: [first, second] })
        const pdf = file('a.pdf', 'application/pdf')
        expect(addBillPages([first], [pdf])).toEqual({ pages: [pdf] })
        expect(addBillPages([pdf], [first])).toEqual({ pages: [first] })
    })

    it.each([
        ['a PDF with a photo', [new File(['x'], 'a.pdf'), new File(['x'], 'b.jpg')], 'pdfAlone'],
        ['an unknown type', [new File(['x'], 'a.xlsx')], 'invalidType'],
        ['an eleventh photo', Array.from({ length: 11 }, (_, i) => new File(['x'], `${i}.jpg`)), 'tooMany'],
    ])('refuses %s', (_name, incoming, problem) => {
        expect(addBillPages([], incoming)).toEqual({ problem })
    })

    it('refuses an oversized HEIC', () => {
        expect(addBillPages([], [file('a.heic', 'image/heic', PURCHASE_DOCUMENT_MAX_BYTES + 1)])).toEqual({ problem: 'tooLarge' })
    })

    it('moves a page and ignores a move past the ends', () => {
        const pages = [jpg('1.jpg'), jpg('2.jpg')]
        expect(moveBillPage(pages, 0, 1)).toEqual([pages[1], pages[0]])
        expect(moveBillPage(pages, 1, -1)).toEqual([pages[1], pages[0]])
        expect(moveBillPage(pages, 0, -1)).toBe(pages)
    })
})
