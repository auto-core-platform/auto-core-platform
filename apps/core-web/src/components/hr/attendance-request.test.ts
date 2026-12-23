import { describe, expect, it } from 'vitest'

import { requestBlockReason, toRequestPayload, type AttendanceRequestDraft } from './attendance-request'

const ZONE = 'Europe/Vienna'
const draft: AttendanceRequestDraft = { day: '2026-12-04', eventId: '', type: 'PAUSE', time: '12:00', endTime: '12:30', reason: ' Pause vergessen ' }

describe('attendance correction request draft', () => {
  it('names what is missing, in the order the fields are shown', () => {
    expect(requestBlockReason({ ...draft, time: '' }, ZONE)).toBe('time')
    expect(requestBlockReason({ ...draft, endTime: '' }, ZONE)).toBe('endTime')
    expect(requestBlockReason({ ...draft, endTime: '11:00' }, ZONE)).toBe('endOrder')
    expect(requestBlockReason({ ...draft, reason: '  ' }, ZONE)).toBe('reason')
    expect(requestBlockReason({ ...draft, day: '2999-01-01' }, ZONE)).toBe('future')
    expect(requestBlockReason(draft, ZONE)).toBeNull()
  })

  it('sends a missing break with its return and a wrong entry without type or return', () => {
    expect(toRequestPayload(draft, ZONE)).toEqual({
      type: 'PAUSE',
      occurredAt: '2026-12-04T11:00:00.000Z',
      endsAt: '2026-12-04T11:30:00.000Z',
      reason: 'Pause vergessen',
    })
    expect(toRequestPayload({ ...draft, eventId: 'e1' }, ZONE)).toEqual({
      eventId: 'e1',
      occurredAt: '2026-12-04T11:00:00.000Z',
      reason: 'Pause vergessen',
    })
  })
})
