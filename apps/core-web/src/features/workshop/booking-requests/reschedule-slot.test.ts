import { describe, expect, it } from 'vitest'

import { requestDurationHours, withSlot } from './reschedule-slot'

const slot = { bayId: 'bay-2', startAt: '2026-12-11T09:00:00.000Z', endAt: '2026-12-11T10:00:00.000Z' }

describe('withSlot', () => {
  it('keeps the selection for a plain accept', () => {
    expect(withSlot({ customerId: 'cust-1', vehicleId: 'v-1' }, null)).toEqual({ customerId: 'cust-1', vehicleId: 'v-1' })
  })
  it('adds bay and window of the chosen slot to the selection', () => {
    expect(withSlot({ createCustomer: true }, slot)).toEqual({
      createCustomer: true,
      bayId: 'bay-2',
      scheduledStartAt: slot.startAt,
      scheduledEndAt: slot.endAt,
    })
  })
})

describe('requestDurationHours', () => {
  it('formats the reserved length as typed hours', () => {
    expect(requestDurationHours({ slotStartAt: slot.startAt, slotEndAt: slot.endAt })).toBe('1')
    expect(requestDurationHours({ slotStartAt: '2026-12-11T09:00:00Z', slotEndAt: '2026-12-11T10:30:00Z' })).toBe('1,5')
  })
})
