import { describe, expect, it } from 'vitest'
import { isDraftComplete, toLocalParts, toOccurredAt } from './attendance-entry-form'

describe('attendance entry form helpers', () => {
  it('converts tenant wall-clock time to UTC across summer and winter time', () => {
    expect(toOccurredAt('Europe/Vienna', '2026-12-04', '16:30')).toBe('2026-12-04T15:30:00.000Z')
    expect(toOccurredAt('Europe/Vienna', '2026-07-03', '16:30')).toBe('2026-07-03T14:30:00.000Z')
  })

  it('returns null for incomplete date or time', () => {
    expect(toOccurredAt('Europe/Vienna', '', '16:30')).toBeNull()
    expect(toOccurredAt('Europe/Vienna', '2026-12-04', '')).toBeNull()
  })

  it('shows an instant as tenant-local date and time', () => {
    expect(toLocalParts('2026-12-04T15:30:00.000Z', 'Europe/Vienna')).toEqual({ date: '2026-12-04', time: '16:30' })
    expect(toLocalParts('2026-12-04T23:30:00.000Z', 'Europe/Vienna')).toEqual({ date: '2026-12-05', time: '00:30' })
  })

  it('needs a reason, and type, date and time when a time is entered', () => {
    const draft = { type: 'CLOCK_OUT', date: '2026-12-04', time: '16:30', reason: '  ' }
    expect(isDraftComplete(draft, true)).toBe(false)
    expect(isDraftComplete({ ...draft, reason: 'Vergessen' }, true)).toBe(true)
    expect(isDraftComplete({ ...draft, time: '', reason: 'Falsch' }, true)).toBe(false)
    expect(isDraftComplete({ ...draft, time: '', reason: 'Falsch' }, false)).toBe(true)
  })
})
