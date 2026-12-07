import { describe, expect, it } from 'vitest'
import { buildLocationSeries, MAX_LOCATION_SERIES } from './location-series'

describe('buildLocationSeries', () => {
    it('builds a zero-padded series 001-050', () => {
        const result = buildLocationSeries({ name: 'Behälter', code: 'TOTE', from: 1, to: 50 })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.entries).toHaveLength(50)
        expect(result.entries[0]).toEqual({ name: 'Behälter 001', code: 'TOTE-001' })
        expect(result.entries[49]).toEqual({ name: 'Behälter 050', code: 'TOTE-050' })
    })

    it('rejects invalid ranges, empty prefixes and oversized series', () => {
        expect(buildLocationSeries({ name: 'B', code: 'T', from: 5, to: 1 })).toEqual({ ok: false, error: 'invalidRange' })
        expect(buildLocationSeries({ name: ' ', code: 'T', from: 1, to: 2 })).toEqual({ ok: false, error: 'missingPrefix' })
        expect(buildLocationSeries({ name: 'B', code: 'T', from: 1, to: MAX_LOCATION_SERIES + 1 })).toEqual({ ok: false, error: 'tooMany' })
    })
})
