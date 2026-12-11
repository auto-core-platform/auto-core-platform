// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { createPlannerDragAnnouncements } from './planner-drag-announcements'

const booking = {
  orderId: '541949a6-3c5e-4e1a-9d7e-111111111111',
  orderNumber: 'WO-2026-0011',
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  bayId: 'bay-1',
  scheduledStartAt: '2099-12-09T08:00:00.000Z',
  scheduledEndAt: '2099-12-09T09:00:00.000Z',
} as PlannerBooking

// Echoes key + params so the test shows which German-facing values reach the translation.
const t = ((key: string, opts?: Record<string, string>) => `${key}|${JSON.stringify(opts ?? {})}`) as never

const announcements = createPlannerDragAnnouncements({
  bookings: [booking],
  bays: [{ id: 'bay-2', name: 'Bühne 2' }],
  openings: [],
  holidays: [],
  timezone: 'Europe/Vienna',
  t,
})
const active = { id: `${booking.orderId}__2099-12-09`, data: { current: { orderId: booking.orderId } } } as never

describe('createPlannerDragAnnouncements', () => {
  it('names the order number instead of the id on pick-up and cancel', () => {
    expect(announcements.onDragStart?.({ active } as never)).toContain('WO-2026-0011')
    expect(announcements.onDragCancel?.({ active } as never)).not.toContain('541949a6')
  })

  it('announces bay, date and time on drop, without ids', () => {
    const text = String(
      announcements.onDragEnd?.({
        active,
        over: { id: 'planner-slot-bay-2__2099-12-09T09:00:00.000Z' },
      } as never),
    )
    expect(text).toContain('droppedOn')
    expect(text).toContain('Bühne 2')
    expect(text).toContain('10:00')
    expect(text).not.toContain('planner-slot')
    expect(text).not.toContain('541949a6')
  })

  it('reports not-moved when dropped outside a slot', () => {
    expect(announcements.onDragEnd?.({ active, over: null } as never)).toContain('droppedOutside')
    expect(announcements.onDragOver?.({ active, over: null } as never)).toContain('notOverTarget')
  })

  it('falls back to a generic label for an unknown booking', () => {
    const unknown = { id: 'x', data: { current: {} } } as never
    expect(announcements.onDragStart?.({ active: unknown } as never)).toContain('orderFallback')
  })
})
