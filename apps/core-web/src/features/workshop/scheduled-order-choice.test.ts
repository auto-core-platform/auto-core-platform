import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import {
  defaultScheduledChoice,
  isScheduledToday,
  pickScheduledOrder,
  scheduledChoicePayload,
} from './scheduled-order-choice'

const NOW = new Date('2026-12-06T10:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000

function order(id: string, startOffsetMs: number | null, status = 'SCHEDULED'): WorkshopOrder {
  return {
    id,
    status,
    scheduled_start_at: startOffsetMs === null ? null : new Date(NOW.getTime() + startOffsetMs).toISOString(),
  } as unknown as WorkshopOrder
}

describe('scheduled order choice', () => {
  it('knows whether the appointment is today in the shop time zone', () => {
    expect(isScheduledToday(order('a', 60 * 60 * 1000), NOW)).toBe(true)
    expect(isScheduledToday(order('a', DAY_MS), NOW)).toBe(false)
    expect(isScheduledToday(order('a', -DAY_MS), NOW)).toBe(false)
  })

  it('picks the scheduled order closest to now and ignores other statuses', () => {
    const picked = pickScheduledOrder([order('far', 3 * DAY_MS), order('near', DAY_MS), order('live', 0, 'INTAKE')], NOW)
    expect(picked?.id).toBe('near')
    expect(pickScheduledOrder([order('live', 0, 'INTAKE')], NOW)).toBeNull()
  })

  it('pre-selects only an appointment of today', () => {
    expect(defaultScheduledChoice(order('a', 0), NOW)).toBe('take')
    expect(defaultScheduledChoice(order('a', DAY_MS), NOW)).toBeNull()
    expect(defaultScheduledChoice(null, NOW)).toBeNull()
  })

  it('builds the create payload from the choice', () => {
    const scheduled = order('a', DAY_MS)
    expect(scheduledChoicePayload(scheduled, 'take')).toEqual({ scheduledOrderId: 'a' })
    expect(scheduledChoicePayload(scheduled, 'separate')).toEqual({ createSeparate: true })
    expect(scheduledChoicePayload(scheduled, null)).toEqual({})
    expect(scheduledChoicePayload(null, 'take')).toEqual({})
  })
})
