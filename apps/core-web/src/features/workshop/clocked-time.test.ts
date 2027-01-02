import { describe, expect, it } from 'vitest'

import { clockedHours, hoursBetween } from './clocked-time'

const at = (time: string) => new Date(`2026-12-30T${time}Z`).getTime()

describe('clocked time in whole minutes', () => {
  it('counts a corrected full hour as one hour, whatever the seconds of the start', () => {
    expect(hoursBetween(at('07:00:28.136'), at('08:00:00'))).toBe(1)
  })

  it('counts running time the same way', () => {
    const task = { trackedHours: 0.5, runningStartedAt: ['2026-12-30T07:00:28.136Z'] }
    expect(clockedHours(task, at('08:00:05'))).toBe(1.5)
  })
})
