export const MAX_LOCATION_SERIES = 100

export interface LocationSeriesEntry {
    name: string
    code: string
}

export type LocationSeriesResult =
    | { ok: true; entries: LocationSeriesEntry[] }
    | { ok: false; error: 'invalidRange' | 'tooMany' | 'missingPrefix' }

/** Builds a numbered series ("Behälter 001" / "TOTE-001") for bulk location creation. */
export function buildLocationSeries(input: {
    name: string
    code: string
    from: number
    to: number
}): LocationSeriesResult {
    const { from, to } = input
    if (!input.name.trim() || !input.code.trim()) return { ok: false, error: 'missingPrefix' }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
        return { ok: false, error: 'invalidRange' }
    }
    if (to - from + 1 > MAX_LOCATION_SERIES) return { ok: false, error: 'tooMany' }
    const width = Math.max(3, String(to).length)
    const entries: LocationSeriesEntry[] = []
    for (let n = from; n <= to; n += 1) {
        const num = String(n).padStart(width, '0')
        entries.push({ name: `${input.name.trim()} ${num}`, code: `${input.code.trim()}-${num}` })
    }
    return { ok: true, entries }
}
