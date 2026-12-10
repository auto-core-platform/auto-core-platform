/** Same rule as the API (`normalizePlate`): whitespace, hyphens and dots are dropped, letters upper-cased. */
const PLATE_SEPARATORS = /[\s.-]+/g

export function normalizePlate(value: string | null | undefined): string {
    return (value ?? '').replace(PLATE_SEPARATORS, '').toUpperCase()
}
