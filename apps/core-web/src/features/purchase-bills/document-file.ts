export const PURCHASE_DOCUMENT_ACCEPT = 'application/pdf,image/jpeg,image/png'
export const PURCHASE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024

const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png'])
const ALLOWED_EXTENSIONS = /\.(pdf|jpe?g|png)$/i

/** Early client check; the server re-checks the file bytes. Some systems report no MIME type, so the extension counts then. */
export function validatePurchaseDocumentFile(file: {
    type: string
    size: number
    name?: string
}): 'invalidType' | 'tooLarge' | null {
    const typeKnown = file.type !== ''
    const typeOk = typeKnown ? ALLOWED_TYPES.has(file.type) : ALLOWED_EXTENSIONS.test(file.name ?? '')
    if (!typeOk) return 'invalidType'
    if (file.size > PURCHASE_DOCUMENT_MAX_BYTES) return 'tooLarge'
    return null
}

/** The original of an incoming bill also takes iPhone photos; the server stores them as JPEG or PDF. */
export const BILL_DOCUMENT_ACCEPT = `${PURCHASE_DOCUMENT_ACCEPT},image/heic,image/heif,.heic,.heif`
export const BILL_DOCUMENT_MAX_PAGES = 10

export type BillPagesProblem = 'invalidType' | 'tooLarge' | 'pdfAlone' | 'tooMany'

const HEIC_EXTENSIONS = /\.hei[cf]$/i

function isHeicFile(file: File): boolean {
    return /^image\/hei[cf]/.test(file.type) || HEIC_EXTENSIONS.test(file.name)
}

export function isPdfFile(file: File): boolean {
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

/** JPEG and HEIC are camera photos and may be shrunk; a PNG is left alone (transparency). */
export function isCameraPhoto(file: File): boolean {
    return file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name) || isHeicFile(file)
}

function billFileProblem(file: File): 'invalidType' | 'tooLarge' | null {
    if (!isHeicFile(file)) return validatePurchaseDocumentFile({ type: file.type, size: file.size, name: file.name })
    return file.size > PURCHASE_DOCUMENT_MAX_BYTES ? 'tooLarge' : null
}

/** Photos are added as further pages; a PDF is a whole document and replaces what was chosen. */
export function addBillPages(current: File[], incoming: File[]): { pages: File[] } | { problem: BillPagesProblem } {
    for (const file of incoming) {
        const problem = billFileProblem(file)
        if (problem) return { problem }
    }
    if (incoming.some(isPdfFile)) {
        return incoming.length === 1 ? { pages: incoming } : { problem: 'pdfAlone' }
    }
    const pages = [...current.filter((file) => !isPdfFile(file)), ...incoming]
    return pages.length > BILL_DOCUMENT_MAX_PAGES ? { problem: 'tooMany' } : { pages }
}

export function moveBillPage(pages: File[], index: number, step: -1 | 1): File[] {
    const target = index + step
    if (target < 0 || target >= pages.length) return pages
    const next = [...pages]
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
}

/**
 * What the automatic draft uploads with it: one finished file. Camera photos may still get further pages, and a
 * later upload would replace the earlier ones, so they wait for the upload button (AUT-3268).
 */
export function autoUploadPages(pages: File[]): File[] {
    return pages.length === 1 && !isCameraPhoto(pages[0]) ? pages : []
}
