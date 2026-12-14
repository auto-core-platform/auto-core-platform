/** VAT rates per legal entity country, mirrors the API allowlist (AT 0/10/13/20, DE 0/7/19). */
const TAX_RATES_BY_COUNTRY: Record<string, readonly string[]> = {
    AT: ['20', '13', '10', '0'],
    DE: ['19', '7', '0'],
}

/** Rates offered for a tenant: the union over its legal entity countries, or every supported rate when unknown. */
export function taxRatesForCountries(countries: ReadonlyArray<string> | undefined): string[] {
    const known = (countries ?? []).filter((country) => country in TAX_RATES_BY_COUNTRY)
    const scope = known.length > 0 ? known : Object.keys(TAX_RATES_BY_COUNTRY)
    const rates = new Set(scope.flatMap((country) => TAX_RATES_BY_COUNTRY[country]))
    return [...rates].sort((a, b) => Number(b) - Number(a))
}

/** True when a stored rate is outside 0–100 or has more than 2 decimals. */
export function isInvalidTaxRate(rate: number | string): boolean {
    const value = Number(rate)
    if (!Number.isFinite(value) || value < 0 || value > 100) return true
    return Math.round(value * 100) / 100 !== value
}
