import { describe, expect, it } from 'vitest'
import { garantieEndsOn } from './gewaehrleistung-due-rows'

describe('garantieEndsOn', () => {
  it.each([
    ['2026-01-15', 12, '2027-01-15'],
    ['2026-08-31', 6, '2027-02-28'],
    ['2026-11-10', 3, '2027-02-10'],
    ['2026-01-31T00:00:00.000Z', 1, '2026-02-28'],
  ])('handover %s + %i months ends %s', (handedOver, months, expected) => {
    expect(garantieEndsOn(handedOver, months)).toBe(expected)
  })

  it('is empty without handover or without a guarantee', () => {
    expect(garantieEndsOn(null, 12)).toBe('')
    expect(garantieEndsOn('2026-01-15', null)).toBe('')
    expect(garantieEndsOn('2026-01-15', 0)).toBe('')
  })
})
