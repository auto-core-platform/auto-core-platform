import { describe, expect, it } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { findBlockingBooking, loanerQuickRange } from './loaner-availability'

function booking(overrides: Partial<LoanerBooking>): LoanerBooking {
  return {
    id: 'b1',
    loanerVehicleId: 'v1',
    plannedFrom: '2026-12-07T07:00:00.000Z',
    plannedTo: '2026-12-07T18:00:00.000Z',
    status: 'RESERVED',
    ...overrides,
  } as LoanerBooking
}

const window = { from: new Date('2026-12-07T07:00:00.000Z'), to: new Date('2026-12-07T16:00:00.000Z') }
const asOf = new Date('2026-12-06T10:00:00.000Z')

describe('loanerQuickRange', () => {
  it('WHEN tomorrow is picked THEN the range is 08:00-17:00 of the next day', () => {
    const now = new Date(2026, 11, 6, 14, 30)
    const range = loanerQuickRange('tomorrow', now)
    expect(range).toEqual({ from: '2026-12-07T08:00', to: '2026-12-07T17:00' })
  })

  it('WHEN today is picked after 08:00 THEN it starts now', () => {
    const range = loanerQuickRange('today', new Date(2026, 11, 6, 9, 15))
    expect(range).toEqual({ from: '2026-12-06T09:15', to: '2026-12-06T17:00' })
  })

  it('WHEN today is picked after closing THEN it still spans an hour', () => {
    const range = loanerQuickRange('today', new Date(2026, 11, 6, 18, 0))
    expect(range).toEqual({ from: '2026-12-06T18:00', to: '2026-12-06T19:00' })
  })
})

describe('findBlockingBooking', () => {
  it('WHEN a reservation overlaps THEN it blocks', () => {
    const blocker = booking({ id: 'r' })
    expect(findBlockingBooking([blocker], 'v1', window, asOf)).toBe(blocker)
  })

  it('WHEN the booking is another vehicle, returned or cancelled THEN nothing blocks', () => {
    const others = [
      booking({ loanerVehicleId: 'v2' }),
      booking({ status: 'RETURNED' }),
      booking({ status: 'CANCELLED' }),
    ]
    expect(findBlockingBooking(others, 'v1', window, asOf)).toBeUndefined()
  })

  it('WHEN a handed-over loan is overdue THEN it blocks a later window', () => {
    const overdue = booking({
      status: 'HANDED_OVER',
      plannedFrom: '2026-12-01T07:00:00.000Z',
      plannedTo: '2026-12-05T17:00:00.000Z',
    })
    expect(findBlockingBooking([overdue], 'v1', window, asOf)).toBe(overdue)
  })

  it('WHEN a handed-over loan ends before the window and is not overdue THEN it does not block', () => {
    const early = booking({
      status: 'HANDED_OVER',
      plannedFrom: '2026-12-01T07:00:00.000Z',
      plannedTo: '2026-12-05T17:00:00.000Z',
    })
    expect(
      findBlockingBooking([early], 'v1', window, new Date('2026-12-04T00:00:00.000Z')),
    ).toBeUndefined()
  })
})
