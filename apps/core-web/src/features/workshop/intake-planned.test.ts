import { describe, expect, it } from 'vitest'
import { isPlannedIntake, offersCheckIn, plannedOrderPayload, type PlannedIntakeInput } from './intake-planned'

/** 2030-06-10 10:00 in Vienna (summer time). */
const NOW = new Date('2030-06-10T08:00:00.000Z')
const input: PlannedIntakeInput = { appointment: '2030-06-11T09:00', tab: 'existing', takesOver: false, pickerlMode: false }

describe('isPlannedIntake (AUT-2836)', () => {
  it('is planned for an appointment in the future, on both vehicle tabs', () => {
    expect(isPlannedIntake(input, NOW)).toBe(true)
    expect(isPlannedIntake({ ...input, tab: 'new-vehicle' }, NOW)).toBe(true)
    expect(isPlannedIntake({ ...input, appointment: '2030-06-10T10:01' }, NOW)).toBe(true)
  })

  it('stays an intake without an appointment, or with one that has started', () => {
    expect(isPlannedIntake({ ...input, appointment: '' }, NOW)).toBe(false)
    expect(isPlannedIntake({ ...input, appointment: '2030-06-10T10:00' }, NOW)).toBe(false)
    expect(isPlannedIntake({ ...input, appointment: '2030-06-09T09:00' }, NOW)).toBe(false)
  })

  it('stays an intake when an appointment is taken over, for §57a and on the registration tab', () => {
    expect(isPlannedIntake({ ...input, takesOver: true }, NOW)).toBe(false)
    expect(isPlannedIntake({ ...input, pickerlMode: true }, NOW)).toBe(false)
    expect(isPlannedIntake({ ...input, tab: 'registration-document' }, NOW)).toBe(false)
  })

  it('sends the status only for a planned order', () => {
    expect(plannedOrderPayload(true)).toEqual({ status: 'SCHEDULED' })
    expect(plannedOrderPayload(false)).toEqual({})
  })

  it('offers the check-in only when the car is there', () => {
    expect(offersCheckIn(true, false)).toBe(true)
    expect(offersCheckIn(true, true)).toBe(false)
    expect(offersCheckIn(false, false)).toBe(false)
  })
})
