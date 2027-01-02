import { describe, expect, it } from 'vitest'
import {
  formatLaborActual,
  formatLaborHours,
  isLaborMinutesDisplay,
  isLaborOverrun,
  liveLaborMinutes,
  plannedLaborHours,
} from './labor-time'

describe('labor-time', () => {
  it('sums only LABOR line quantities as planned hours', () => {
    expect(
      plannedLaborHours([
        { id: '1', type: 'LABOR', description: 'a', qty: 0.4, blocksCompletion: false },
        { id: '2', type: 'LABOR', description: 'b', qty: 0.2, blocksCompletion: false },
        { id: '3', type: 'PART', description: 'c', qty: 5, blocksCompletion: false },
      ]),
    ).toBeCloseTo(0.6)
  })

  it('takes the planned hours of a fixed-price line, not its quantity (AUT-4352)', () => {
    expect(
      plannedLaborHours([
        { id: '1', type: 'LABOR', description: 'a', qty: 1, plannedHours: 2.5, blocksCompletion: false },
        { id: '2', type: 'LABOR', description: 'b', qty: 1, plannedHours: 0, blocksCompletion: false },
      ]),
    ).toBe(2.5)
  })

  it('ticks live only while running', () => {
    expect(liveLaborMinutes(10, true, 0, 3 * 60_000 + 500)).toBe(13)
    expect(liveLaborMinutes(10, false, 0, 3 * 60_000)).toBe(10)
    expect(liveLaborMinutes(10, true, 5000, 0)).toBe(10)
  })

  it('moves on with the minute of the clock, not a minute after loading (AUT-4961)', () => {
    const at = (time: string) => Date.parse(`2026-12-30T${time}Z`)
    expect(liveLaborMinutes(0, true, at('08:00:50'), at('08:00:59'))).toBe(0)
    expect(liveLaborMinutes(0, true, at('08:00:50'), at('08:01:00'))).toBe(1)
    expect(liveLaborMinutes(0, true, at('08:00:50'), at('08:05:10'))).toBe(5)
  })

  it('flags overrun from 100 % of the estimate, never without one', () => {
    expect(isLaborOverrun(35, 0.6)).toBe(false)
    expect(isLaborOverrun(36, 0.6)).toBe(true)
    expect(isLaborOverrun(90, 0)).toBe(false)
    expect(isLaborOverrun(36, 0.4 + 0.2)).toBe(true)
  })

  it('formats hours with one decimal in the app locale', () => {
    expect(formatLaborHours(0.4)).toBe('0,4')
    expect(formatLaborHours(0.4, 'en')).toBe('0.4')
  })

  it('shows minutes below 0.1 h and hours from 6 minutes', () => {
    expect(isLaborMinutesDisplay(2)).toBe(true)
    expect(isLaborMinutesDisplay(5)).toBe(true)
    expect(isLaborMinutesDisplay(6)).toBe(false)
    expect(isLaborMinutesDisplay(0)).toBe(false)
  })

  it('never renders booked time above zero as 0,0 hours', () => {
    for (let m = 1; m < 6; m += 1) expect(formatLaborActual(m, 'de')).toBe(String(m))
    for (let m = 6; m < 600; m += 1) expect(formatLaborActual(m, 'de')).not.toBe('0,0')
  })
})
