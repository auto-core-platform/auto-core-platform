import { describe, expect, it } from 'vitest'
import {
  formatLaborHours,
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

  it('ticks live only while running', () => {
    expect(liveLaborMinutes(10, true, 0, 3 * 60_000 + 500)).toBe(13)
    expect(liveLaborMinutes(10, false, 0, 3 * 60_000)).toBe(10)
    expect(liveLaborMinutes(10, true, 5000, 0)).toBe(10)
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
})
