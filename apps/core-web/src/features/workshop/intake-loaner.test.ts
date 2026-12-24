import { describe, expect, it } from 'vitest'
import { intakeLoanerPeriod, intakeLoanerProposal } from './intake-loaner'

// Winter time: the shop's wall clock (Europe/Vienna) is UTC+1.
const NOW = new Date('2026-12-10T08:00:00.000Z')
const none = { appointment: '', pickup: '', takenOver: null }

describe('intakeLoanerProposal', () => {
  it('lasts from now until the promised pickup tomorrow 17:00', () => {
    expect(intakeLoanerProposal({ ...none, pickup: '2026-12-11T17:00' }, NOW)).toEqual({
      from: '2026-12-10T09:00',
      to: '2026-12-11T17:00',
    })
  })

  it('starts at the appointment of a later day', () => {
    const schedule = { ...none, appointment: '2026-12-14T08:00', pickup: '2026-12-15T17:00' }
    expect(intakeLoanerProposal(schedule, NOW)).toEqual({ from: '2026-12-14T08:00', to: '2026-12-15T17:00' })
  })

  it('takes the planned end of the appointment without a promise, like booking from the order', () => {
    expect(intakeLoanerProposal({ ...none, appointment: '2026-12-14T08:00' }, NOW)).toEqual({
      from: '2026-12-14T08:00',
      to: '2026-12-14T09:00',
    })
  })

  it('lasts until the next day without any schedule', () => {
    expect(intakeLoanerProposal(none, NOW)).toEqual({ from: '2026-12-10T09:00', to: '2026-12-11T09:00' })
  })

  it('follows the times of the appointment it takes over', () => {
    const takenOver = {
      scheduled_start_at: '2026-12-10T12:00:00.000Z',
      scheduled_end_at: '2026-12-10T13:00:00.000Z',
      pickup_promised_at: '2026-12-12T15:00:00.000Z',
    }
    expect(intakeLoanerProposal({ ...none, takenOver }, NOW)).toEqual({
      from: '2026-12-10T13:00',
      to: '2026-12-12T16:00',
    })
  })
})

describe('intakeLoanerPeriod', () => {
  it('turns the dialog values into instants', () => {
    expect(intakeLoanerPeriod({ from: '2026-12-10T09:00', to: '2026-12-11T17:00' }, NOW)).toEqual({
      from: '2026-12-10T08:00:00.000Z',
      to: '2026-12-11T16:00:00.000Z',
    })
  })

  it.each([
    ['an empty end', { from: '2026-12-10T09:00', to: '' }],
    ['an end before the start', { from: '2026-12-11T09:00', to: '2026-12-10T17:00' }],
    ['an end in the past', { from: '2026-12-08T09:00', to: '2026-12-09T17:00' }],
  ])('rejects %s', (_name, range) => {
    expect(intakeLoanerPeriod(range, NOW)).toBeNull()
  })
})
