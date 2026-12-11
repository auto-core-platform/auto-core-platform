import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { bayOccupiedMessage, plannerDragBlocker } from './planner-bay-occupied'

const t = ((key: string, options?: Record<string, string>) =>
  `${key}|${options?.orderNumber}|${options?.date}|${options?.range}`) as never

const booking = (orderId: string, orderNumber: string, bayId: string, start: string, end: string) =>
  ({ orderId, orderNumber, bayId, scheduledStartAt: start, scheduledEndAt: end }) as PlannerBooking

describe('bayOccupiedMessage', () => {
  const error = (extra: Record<string, unknown> = {}) => ({
    status: 409,
    data: {
      code: 'WORKSHOP_BAY_OCCUPIED',
      orderNumber: 'WO-2026-0001',
      startAt: '2026-12-07T07:00:00.000Z',
      endAt: '2026-12-07T09:00:00.000Z',
      ...extra,
    },
  })

  it('WHEN the 409 names the blocking order THEN order number, day and local window are returned', () => {
    const message = bayOccupiedMessage(error(), t, 'Europe/Vienna')
    expect(message).toContain('planner.page.bayOccupied|WO-2026-0001|')
    expect(message).toContain('08:00–10:00')
  })

  it('WHEN the code differs or the window is missing THEN null keeps the generic failure toast', () => {
    expect(bayOccupiedMessage({ status: 409, data: { code: 'HTTP_409' } }, t, 'Europe/Vienna')).toBeNull()
    expect(bayOccupiedMessage(error({ startAt: undefined }), t, 'Europe/Vienna')).toBeNull()
  })
})

describe('plannerDragBlocker', () => {
  const bookings = [
    booking('a', 'WO-2026-0001', 'bay-1', '2026-12-07T07:00:00.000Z', '2026-12-07T09:00:00.000Z'),
    booking('b', 'WO-2026-0013', 'bay-1', '2026-12-08T07:00:00.000Z', '2026-12-08T11:00:00.000Z'),
  ]
  const request = (bayId: string, startIso: string) => ({ orderId: 'b', bayId, startIso, durationMs: 4 * 3_600_000 })

  it('WHEN the dragged window overlaps another order on the bay THEN that order number is returned', () => {
    expect(plannerDragBlocker(bookings, request('bay-1', '2026-12-07T07:00:00.000Z'))).toBe('WO-2026-0001')
  })

  it('WHEN the bay is free, the order is itself, or the window only touches THEN there is no blocker', () => {
    expect(plannerDragBlocker(bookings, request('bay-2', '2026-12-07T07:00:00.000Z'))).toBeNull()
    expect(plannerDragBlocker(bookings, request('bay-1', '2026-12-08T07:00:00.000Z'))).toBeNull()
    expect(plannerDragBlocker(bookings, request('bay-1', '2026-12-07T09:00:00.000Z'))).toBeNull()
  })
})
