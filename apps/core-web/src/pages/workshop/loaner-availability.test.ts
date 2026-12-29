import { describe, expect, it } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { availabilityKind, availabilityPhase, buildAvailabilityRows, findBlockingBooking } from './loaner-availability'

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

describe('availabilityPhase', () => {
  const base = { rangeValid: true, isError: false, isLoading: false, itemCount: 2 }
  it('WHEN states are combined THEN the first matching phase wins', () => {
    expect(availabilityPhase({ ...base, rangeValid: false, isError: true })).toBe('invalid')
    expect(availabilityPhase({ ...base, isError: true, isLoading: true })).toBe('error')
    expect(availabilityPhase({ ...base, isLoading: true })).toBe('loading')
    expect(availabilityPhase({ ...base, itemCount: 0 })).toBe('empty')
    expect(availabilityPhase(base)).toBe('list')
  })
})

describe('buildAvailabilityRows', () => {
  it('WHEN a vehicle is unavailable THEN its row carries the blocking booking, free ones none', () => {
    const blocker = booking({ id: 'r' })
    const rows = buildAvailabilityRows(
      {
        from: window.from.toISOString(),
        to: window.to.toISOString(),
        asOf: asOf.toISOString(),
        data: [
          { vehicle: { id: 'v1' }, available: false },
          { vehicle: { id: 'v2' }, available: true },
        ],
      },
      [blocker],
      window,
    )
    expect(rows.map((row) => row.blocker)).toEqual([blocker, undefined])
  })

  it('WHEN a vehicle is issued and not overdue THEN its row carries the loan, even outside the window (AUT-2714)', () => {
    const loan = booking({ id: 'l', status: 'HANDED_OVER', plannedTo: '2026-12-06T18:00:00.000Z' })
    const rows = buildAvailabilityRows(
      {
        from: window.from.toISOString(),
        to: window.to.toISOString(),
        asOf: asOf.toISOString(),
        data: [
          { vehicle: { id: 'v1' }, available: true },
          { vehicle: { id: 'v2' }, available: true },
        ],
      },
      [loan, booking({ id: 'r', loanerVehicleId: 'v2' })],
      window,
    )
    expect(rows.map((row) => row.loan)).toEqual([loan, null])
  })

  it('WHEN there is no response THEN there are no rows', () => {
    expect(buildAvailabilityRows(undefined, [], window)).toEqual([])
  })
})

describe('availabilityKind', () => {
  const free = { available: true, vehicle: {} }
  const busy = { available: false, vehicle: {} }
  const handedOver = (plannedTo: string) => booking({ status: 'HANDED_OVER', plannedTo })
  it.each([
    ['free', free, undefined],
    ['reserved', busy, booking({ status: 'RESERVED' })],
    ['handed over, not yet due', busy, handedOver('2026-12-08T17:00:00.000Z')],
    ['overdue', busy, handedOver('2026-12-05T17:00:00.000Z')],
    ['maintenance', { available: false, vehicle: { status: 'MAINTENANCE' } }, undefined],
    ['booked without a known booking', busy, undefined],
  ] as const)('WHEN the vehicle is %s THEN the kind matches', (label, item, blocker) => {
    const expected = {
      free: 'free',
      reserved: 'reserved',
      'handed over, not yet due': 'reserved',
      overdue: 'overdue',
      maintenance: 'maintenance',
      'booked without a known booking': 'busy',
    }[label]
    expect(availabilityKind(item, blocker, asOf)).toBe(expected)
  })
})

describe('findBlockingBooking with several blockers', () => {
  it('WHEN two bookings block THEN the one ending last is returned', () => {
    const early = booking({ id: 'a', plannedTo: '2026-12-07T10:00:00.000Z' })
    const late = booking({ id: 'b', plannedFrom: '2026-12-07T12:00:00.000Z', plannedTo: '2026-12-07T19:00:00.000Z' })
    expect(findBlockingBooking([early, late], 'v1', window, asOf)).toBe(late)
  })
})

describe('open workshop order (AUT-3996)', () => {
  it('WHEN no booking blocks but an open order does THEN the kind is "order"', () => {
    const item = { available: false, openOrderNumber: 'WA-1', vehicle: { status: 'AVAILABLE' } }
    expect(availabilityKind(item, undefined, asOf)).toBe('order')
  })
})
