export const MAX_LOCATION_SERIES = 100

export interface LocationSeriesEntry {
    name: string
    code: string
}

export type LocationSeriesResult =
    | { ok: true; entries: LocationSeriesEntry[] }
    | { ok: false; error: 'invalidRange' | 'tooMany' | 'missingPrefix' }

const trimPrefix = (value: string) => value.trim().replace(/[\s-]+$/, '')

/** First and last code of a valid series, for the live preview ("ZS-TOTE-001 … ZS-TOTE-005"). */
export function locationSeriesPreview(input: { name: string; code: string; from: number; to: number }): string | null {
    const result = buildLocationSeries(input)
    if (!result.ok) return null
    const first = result.entries[0].code
    const last = result.entries[result.entries.length - 1].code
    return first === last ? first : `${first} … ${last}`
}

/** Builds a numbered series ("Behälter 001" / "TOTE-001") for bulk location creation. */
export function buildLocationSeries(input: {
    name: string
    code: string
    from: number
    to: number
}): LocationSeriesResult {
    const { from, to } = input
    const name = trimPrefix(input.name)
    const code = trimPrefix(input.code)
    if (!name || !code) return { ok: false, error: 'missingPrefix' }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
        return { ok: false, error: 'invalidRange' }
    }
    if (to - from + 1 > MAX_LOCATION_SERIES) return { ok: false, error: 'tooMany' }
    const width = Math.max(3, String(to).length)
    const entries: LocationSeriesEntry[] = []
    for (let n = from; n <= to; n += 1) {
        const num = String(n).padStart(width, '0')
        entries.push({ name: `${name} ${num}`, code: `${code}-${num}` })
    }
    return { ok: true, entries }
}
