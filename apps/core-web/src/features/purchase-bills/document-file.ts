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
