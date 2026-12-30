// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { activePreset, endAfterMinutes, endAtDayClose, endForPreset } from './planner-duration'

const openings = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))
const sunday = { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' }
const start = '2026-12-09T06:30:00.000Z' // Wed 07:30 Vienna

describe('planner-duration', () => {
  it('adds minutes to the start', () => {
    expect(endAfterMinutes(start, 120)).toBe('2026-12-09T08:30:00.000Z')
    expect(endAfterMinutes('', 60)).toBe('')
  })

  it('full day ends at closing time', () => {
    expect(endAtDayClose(start, openings, [], 'Europe/Vienna')).toBe('2026-12-09T16:00:00.000Z')
    expect(endForPreset('day', start, openings, [], 'Europe/Vienna')).toBe('2026-12-09T16:00:00.000Z')
  })

  it('full day is empty on a closed day', () => {
    expect(endAtDayClose('2026-12-13T07:00:00.000Z', [...openings, sunday], [], 'Europe/Vienna')).toBe('')
  })

  it('detects the active preset', () => {
    expect(activePreset(start, '2026-12-09T10:30:00.000Z', openings, [], 'Europe/Vienna')).toBe(240)
    expect(activePreset(start, '2026-12-09T07:00:00.000Z', openings, [], 'Europe/Vienna')).toBe(30)
    expect(activePreset(start, '2026-12-09T09:00:00.000Z', openings, [], 'Europe/Vienna')).toBeNull()
  })

  it('offers 1.5 h and 3 h as quick durations (AUT-4130)', () => {
    expect(activePreset(start, '2026-12-09T08:00:00.000Z', openings, [], 'Europe/Vienna')).toBe(90)
    expect(activePreset(start, '2026-12-09T09:30:00.000Z', openings, [], 'Europe/Vienna')).toBe(180)
  })
})
