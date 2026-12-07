/** Standard VAT rates offered in the revenue group dialog (AT: 20/13/10/0, DE: 19/7/0). */
export const STANDARD_TAX_RATES = ['20', '19', '13', '10', '7', '0'] as const

/** Parses a rate typed with comma or dot; null when not a finite 0–100 number with at most 2 decimals. */
export function parseTaxRateInput(raw: string): number | null {
    const normalized = raw.trim().replace(',', '.')
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return null
    const value = Number(normalized)
    return value >= 0 && value <= 100 ? value : null
}

/** True when a stored rate is outside 0–100 or has more than 2 decimals. */
export function isInvalidTaxRate(rate: number | string): boolean {
    const value = Number(rate)
    if (!Number.isFinite(value) || value < 0 || value > 100) return true
    return Math.round(value * 100) / 100 !== value
}
