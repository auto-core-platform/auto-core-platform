import { describe, expect, it } from 'vitest'

import type { AttendanceEvent } from '@/api/hr'
import { findPartnerEvent } from './attendance-entry-partner'

const ev = (id: string, type: AttendanceEvent['type'], time: string, voided = false): AttendanceEvent => ({
  id,
  employeeId: 'emp-1',
  type,
  source: 'MANAGER',
  occurredAt: `2026-12-08T${time}:00.000Z`,
  note: null,
  createdAt: `2026-12-08T${time}:00.000Z`,
  correctsEventId: null,
  voided,
  voidReason: null,
  voidedAt: null,
  needsReview: false,
})

describe('findPartnerEvent (AUT-2399)', () => {
  const day = [ev('in-1', 'CLOCK_IN', '06:50'), ev('pause', 'PAUSE', '11:00'), ev('in-2', 'CLOCK_IN', '11:30'), ev('out', 'CLOCK_OUT', '15:00')]

  it('pairs a Pause with the Kommen that ends it, and back', () => {
    expect(findPartnerEvent(day, day[1])?.id).toBe('in-2')
    expect(findPartnerEvent(day, day[2])?.id).toBe('pause')
  })

  it('pairs Gehen with the Kommen before it and a lone Kommen with its Gehen', () => {
    expect(findPartnerEvent(day, day[3])?.id).toBe('in-2')
    const lone = [ev('a', 'CLOCK_IN', '07:00'), ev('b', 'CLOCK_OUT', '15:00')]
    expect(findPartnerEvent(lone, lone[0])?.id).toBe('b')
  })

  it('has no partner for a Kommen followed by a Pause, and ignores voided entries', () => {
    expect(findPartnerEvent(day, day[0])).toBeNull()
    expect(findPartnerEvent([...day, ev('x', 'CLOCK_IN', '11:15', true)], day[1])?.id).toBe('in-2')
  })
})
