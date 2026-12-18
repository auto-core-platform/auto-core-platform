import { describe, expect, it } from 'vitest'
import { entryBlockReason, expectedNextType, isDraftComplete, isOccurredAtInFuture, todayInZone, toLocalParts, toOccurredAt } from './attendance-entry-form'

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

  it('flags times beyond now plus the 2 minute API tolerance, in the tenant zone', () => {
    const now = new Date('2026-12-04T10:00:00.000Z') // 11:00 Vienna
    expect(isOccurredAtInFuture('Europe/Vienna', '2026-12-04', '11:02', now)).toBe(false)
    expect(isOccurredAtInFuture('Europe/Vienna', '2026-12-04', '11:03', now)).toBe(true)
    expect(isOccurredAtInFuture('Europe/Vienna', '2026-12-04', '10:59', now)).toBe(false)
    expect(isOccurredAtInFuture('Europe/Vienna', '2026-12-05', '00:00', now)).toBe(true)
    expect(isOccurredAtInFuture('Europe/Vienna', '2026-12-04', '', now)).toBe(false)
  })

  it('names today in the tenant zone across UTC midnight', () => {
    expect(todayInZone('Europe/Vienna', new Date('2026-12-04T23:30:00.000Z'))).toBe('2026-12-05')
  })

  it('AUT-2593: expects clock-in unless the last live entry is a clock-in', () => {
    const entry = (type: string, occurredAt: string, extra: object = {}) => ({ employeeId: 'e1', type, occurredAt, ...extra })
    expect(expectedNextType([], 'e1')).toBe('CLOCK_IN')
    expect(expectedNextType([entry('CLOCK_IN', '2026-12-04T06:00:00Z')], 'e1')).toBe('CLOCK_OUT')
    expect(expectedNextType([entry('CLOCK_IN', '2026-12-04T06:00:00Z'), entry('CLOCK_OUT', '2026-12-04T14:00:00Z')], 'e1')).toBe('CLOCK_IN')
    expect(expectedNextType([entry('CLOCK_IN', '2026-12-04T06:00:00Z', { voided: true })], 'e1')).toBe('CLOCK_IN')
    expect(expectedNextType([entry('CLOCK_IN', '2026-12-04T06:00:00Z', { employeeId: 'e2' })], 'e1')).toBe('CLOCK_IN')
  })

  it('AUT-2593: names the first missing thing that blocks saving', () => {
    const draft = { type: 'CLOCK_IN', date: '2026-12-04', time: '', reason: '' }
    expect(entryBlockReason(draft, true, false)).toBe('time')
    expect(entryBlockReason({ ...draft, time: '08:00' }, true, false)).toBe('reason')
    expect(entryBlockReason({ ...draft, time: '08:00', reason: 'x' }, true, true)).toBe('future')
    expect(entryBlockReason({ ...draft, reason: 'x' }, false, false)).toBeNull()
  })
})
