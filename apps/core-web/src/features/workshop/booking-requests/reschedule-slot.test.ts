import { describe, expect, it } from 'vitest'

import { buildAcceptPayload, requestDurationHours } from './reschedule-slot'

const slot = { bayId: 'bay-2', startAt: '2026-12-11T09:00:00.000Z', endAt: '2026-12-11T10:00:00.000Z' }

describe('buildAcceptPayload', () => {
  it('sends nothing for a plain accept', () => {
    expect(buildAcceptPayload(null, null)).toBeUndefined()
  })
  it('sends only the customer after a candidate pick', () => {
    expect(buildAcceptPayload('cust-1', null)).toEqual({ customerId: 'cust-1' })
  })
  it('sends bay and window of the chosen slot, with the customer when picked', () => {
    expect(buildAcceptPayload('cust-1', slot)).toEqual({
      customerId: 'cust-1',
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
