import { describe, expect, it } from 'vitest'

import { todayInZone } from './attendance-entry-form'
import { requestBlockReason, toRequestPayload, type AttendanceRequestDraft } from './attendance-request'

const ZONE = 'Europe/Vienna'
const draft: AttendanceRequestDraft = { day: '2026-12-04', eventId: '', type: 'PAUSE', time: '12:00', endTime: '12:30', reason: ' Pause vergessen ' }

describe('attendance correction request draft', () => {
  it('names what is missing, in the order the fields are shown', () => {
    expect(requestBlockReason({ ...draft, time: '' }, ZONE, [])).toBe('time')
    expect(requestBlockReason({ ...draft, endTime: '' }, ZONE, [])).toBe('endTime')
    expect(requestBlockReason({ ...draft, endTime: '11:00' }, ZONE, [])).toBe('endOrder')
    expect(requestBlockReason({ ...draft, reason: '  ' }, ZONE, [])).toBe('reason')
    expect(requestBlockReason({ ...draft, day: '2999-01-01' }, ZONE, [])).toBe('future')
    expect(requestBlockReason(draft, ZONE, [])).toBeNull()
  })

  it('sends a missing break with its return and a wrong entry without type or return', () => {
    expect(toRequestPayload(draft, ZONE, [])).toEqual({
      type: 'PAUSE',
      occurredAt: '2026-12-04T11:00:00.000Z',
      endsAt: '2026-12-04T11:30:00.000Z',
      reason: 'Pause vergessen',
    })
    expect(toRequestPayload({ ...draft, eventId: 'e1' }, ZONE, [])).toEqual({
      eventId: 'e1',
      occurredAt: '2026-12-04T11:00:00.000Z',
      reason: 'Pause vergessen',
    })
  })

  it('asks for the Gehen with a Kommen missing on a past day, not with one of today', () => {
    const shift = { ...draft, type: 'CLOCK_IN', time: '00:00', endTime: '' }
    expect(requestBlockReason(shift, ZONE, [])).toBe('endTime')
    expect(toRequestPayload({ ...shift, time: '08:00', endTime: '17:00' }, ZONE, []).endsAt).toBe('2026-12-04T16:00:00.000Z')
    expect(requestBlockReason({ ...shift, day: todayInZone(ZONE) }, ZONE, [])).toBeNull()
  })

  it('sends a forgotten return on a past day alone, without a Gehen', () => {
    const back = { ...draft, type: 'CLOCK_IN', time: '12:30', endTime: '' }
    const entries = [
      { type: 'CLOCK_IN' as const, occurredAt: '2026-12-04T06:00:00.000Z' },
      { type: 'PAUSE' as const, occurredAt: '2026-12-04T11:00:00.000Z' },
      { type: 'CLOCK_OUT' as const, occurredAt: '2026-12-04T15:00:00.000Z' },
    ]
    expect(requestBlockReason(back, ZONE, entries)).toBeNull()
    expect(toRequestPayload(back, ZONE, entries)).not.toHaveProperty('endsAt')
    expect(requestBlockReason({ ...back, time: '05:00' }, ZONE, entries)).toBe('endTime')
  })
})
