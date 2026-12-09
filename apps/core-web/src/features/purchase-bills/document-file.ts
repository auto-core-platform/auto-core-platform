export const PURCHASE_DOCUMENT_ACCEPT = 'application/pdf,image/jpeg,image/png'
export const PURCHASE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024

const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png'])

/** Early client check; the server re-checks the file bytes. */
export function validatePurchaseDocumentFile(file: { type: string; size: number }): 'invalidType' | 'tooLarge' | null {
    if (!ALLOWED_TYPES.has(file.type)) return 'invalidType'
    if (file.size > PURCHASE_DOCUMENT_MAX_BYTES) return 'tooLarge'
    return null
}
