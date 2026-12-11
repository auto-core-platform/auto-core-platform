import { describe, expect, it } from 'vitest'
import { serviceDateOf } from './labor-resolution'

describe('serviceDateOf', () => {
  it('takes the local calendar day of the scheduled start', () => {
    expect(serviceDateOf(new Date(2027, 0, 15, 9, 30).toISOString())).toBe('2027-01-15')
  })

  it.each([null, undefined, '', 'not-a-date'])('is undefined for %s so the rate of today applies', (input) => {
    expect(serviceDateOf(input)).toBeUndefined()
  })
})
