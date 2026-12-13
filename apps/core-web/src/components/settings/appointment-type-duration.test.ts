import { describe, expect, it } from 'vitest'
import { customerDurationMinutes, isDurationValid } from './appointment-type-duration'

describe('appointment type duration', () => {
  it('rounds up to the slot grid', () => {
    expect(customerDurationMinutes(45, 30)).toBe(60)
    expect(customerDurationMinutes(30, 30)).toBe(30)
    expect(customerDurationMinutes(1, 15)).toBe(15)
  })

  it('keeps the duration without a known grid', () => {
    expect(customerDurationMinutes(45, null)).toBe(45)
    expect(customerDurationMinutes(45, undefined)).toBe(45)
  })

  it('accepts whole minutes from 1 to 600 only', () => {
    expect(isDurationValid('1')).toBe(true)
    expect(isDurationValid('600')).toBe(true)
    expect(isDurationValid('')).toBe(false)
    expect(isDurationValid('0')).toBe(false)
    expect(isDurationValid('601')).toBe(false)
    expect(isDurationValid('4.5')).toBe(false)
  })
})
