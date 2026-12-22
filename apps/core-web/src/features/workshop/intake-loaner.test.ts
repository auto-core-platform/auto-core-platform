import { describe, expect, it } from 'vitest'
import { intakeLoanerWindow } from './intake-loaner'

describe('intakeLoanerWindow', () => {
  const now = new Date(2030, 4, 10, 9, 0)
  const endOf = (day: number) => new Date(2030, 4, day, 23, 59).toISOString()

  it('ends today without a promised pickup', () => {
    expect(intakeLoanerWindow(now)).toEqual({ from: now.toISOString(), to: endOf(10) })
  })

  it('covers the day of a later promised pickup (AUT-3910)', () => {
    expect(intakeLoanerWindow(now, new Date(2030, 4, 12, 16, 0).toISOString()).to).toBe(endOf(12))
  })

  it('ignores a pickup in the past', () => {
    expect(intakeLoanerWindow(now, new Date(2030, 4, 8, 16, 0).toISOString()).to).toBe(endOf(10))
  })
})
