import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { findFreeFittingBay, sheetBayRequirement, type FittingBayQuery } from './planner-bay-fit'

const bays = [
  { id: 'lift', name: 'Lift', kind: 'LIFT' },
  { id: 'retired', name: 'Old', kind: 'ALIGNMENT', isActive: false },
  { id: 'align-1', name: 'Align 1', kind: 'ALIGNMENT' },
  { id: 'align-2', name: 'Align 2', kind: 'ALIGNMENT' },
]
const booked = plannerBooking('0001', '08:00', '09:00', { bayId: 'align-1' })
const query: FittingBayQuery = {
  requirement: { kind: 'ALIGNMENT', typeName: 'Achsvermessung' },
  bays,
  bookings: [booked],
  startAt: booked.scheduledStartAt,
  endAt: booked.scheduledEndAt,
}

describe('findFreeFittingBay (AUT-4141)', () => {
  it('skips deactivated and occupied bays of the needed kind', () => {
    expect(findFreeFittingBay(query)?.id).toBe('align-2')
  })

  it('does not count the own booking as occupying', () => {
    expect(findFreeFittingBay({ ...query, ignoreOrderId: booked.orderId })?.id).toBe('align-1')
  })

  it('finds none when an online request holds the last one, or without a window', () => {
    const onlineRequests = [{ requestId: 'r', bayId: 'align-2', customerName: 'x', start: query.startAt, end: query.endAt }]
    expect(findFreeFittingBay({ ...query, onlineRequests })).toBeUndefined()
    expect(findFreeFittingBay({ ...query, startAt: '', endAt: '' })).toBeUndefined()
  })

  it('takes the requirement from the order to schedule, else from the chosen type', () => {
    const types = [{ id: 't', name: 'Achsvermessung', requiredBayKind: 'ALIGNMENT' }, { id: 'u', name: 'Service' }] as never
    expect(sheetBayRequirement(null, types, 't')).toEqual(query.requirement)
    expect(sheetBayRequirement(null, types, 'u')).toBeUndefined()
    expect(sheetBayRequirement({ orderId: 'o' }, types, 't')).toBeUndefined()
    expect(sheetBayRequirement({ orderId: 'o', bayRequirement: query.requirement }, types, '')).toEqual(query.requirement)
  })
})
