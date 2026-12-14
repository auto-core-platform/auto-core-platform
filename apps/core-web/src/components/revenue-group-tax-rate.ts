/** Allowed rates from the API as select options, highest first; empty until the list is known. */
export function sortedRateOptions(rates: ReadonlyArray<number> | undefined): string[] {
    return [...(rates ?? [])].sort((a, b) => b - a).map(String)
}

/** True when a stored rate is outside 0–100 or has more than 2 decimals. */
export function isInvalidTaxRate(rate: number | string): boolean {
    const value = Number(rate)
    if (!Number.isFinite(value) || value < 0 || value > 100) return true
    return Math.round(value * 100) / 100 !== value
}
