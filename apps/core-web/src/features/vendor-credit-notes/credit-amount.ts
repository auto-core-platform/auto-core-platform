/** "1.234,50", "1234.5" or "12" as a positive amount with at most two decimals; null otherwise. */
export function parseCreditAmount(text: string): number | null {
    const trimmed = text.trim()
    const normalized = trimmed.includes(',') ? trimmed.replace(/\./g, '').replace(',', '.') : trimmed
    if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
    const value = Number(normalized)
    return value > 0 ? value : null
}
