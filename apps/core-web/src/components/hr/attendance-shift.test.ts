import { describe, expect, it } from 'vitest'
import { shiftBlocker, shiftEndDate, shiftMinutes, shiftBreaks } from './attendance-shift'

const ZONE = 'Europe/Vienna'
const night = { date: '2025-12-14', from: '22:00', to: '06:00', reason: 'Pannendienst' }

describe('attendance shift helpers (AUT-3005)', () => {
  it('puts "Gehen" on the next day only when it is earlier than "Kommen"', () => {
    expect(shiftEndDate(night)).toBe('2025-12-15')
    expect(shiftEndDate({ ...night, date: '2025-12-31' })).toBe('2026-01-01')
    expect(shiftEndDate({ ...night, from: '07:00', to: '15:00' })).toBe('2025-12-14')
    expect(shiftEndDate({ ...night, to: '22:00' })).toBe('2025-12-14')
    expect(shiftEndDate({ ...night, to: '' })).toBe('2025-12-14')
  })

  it('accepts a night shift and still blocks equal times', () => {
    expect(shiftBlocker(night, ZONE)).toBeNull()
    expect(shiftBlocker({ ...night, to: '22:00' }, ZONE)).toBe('order')
    expect(shiftBlocker({ ...night, reason: ' ' }, ZONE)).toBe('fillAll')
  })

  it('counts real minutes, also across a DST change', () => {
    expect(shiftMinutes(night, ZONE)).toBe(480)
    expect(shiftMinutes({ ...night, date: '2026-03-28' }, ZONE)).toBe(420)
    expect(shiftMinutes({ ...night, to: '22:00' }, ZONE)).toBeNull()
    expect(shiftMinutes({ ...night, from: '' }, ZONE)).toBeNull()
  })

  it('AUT-3006: takes a break inside a night shift, also after midnight', () => {
    const night = { date: '2025-12-14', from: '22:00', to: '06:00', reason: 'x', breakFrom: '01:00', breakTo: '01:30' }
    expect(shiftBlocker(night, 'Europe/Vienna')).toBeNull()
    expect(shiftBreaks(night, 'Europe/Vienna')).toEqual([{ startAt: '2025-12-15T00:00:00.000Z', endAt: '2025-12-15T00:30:00.000Z' }])
    expect(shiftBlocker({ ...night, breakFrom: '23:45', breakTo: '00:15' }, 'Europe/Vienna')).toBeNull()
    expect(shiftBlocker({ ...night, breakFrom: '12:00', breakTo: '12:30' }, 'Europe/Vienna')).toBe('breakRange')
    expect(shiftBlocker({ ...night, breakTo: '' }, 'Europe/Vienna')).toBe('breakPair')
  })
})
