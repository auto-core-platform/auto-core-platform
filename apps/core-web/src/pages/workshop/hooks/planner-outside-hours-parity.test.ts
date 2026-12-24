// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DragEndEvent } from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { usePlannerSlotChecks } from '@/features/workshop/planner/usePlannerSlotChecks'
import { usePlannerDragAndDrop } from './usePlannerDragAndDrop'

vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }))

const TZ = 'Europe/Vienna'
const openings = [
  { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 3, isClosed: true, openTime: '07:30', closeTime: '17:00' },
]
const t = ((key: string) => key) as never

function booking(startIso: string, endIso: string): PlannerBooking {
  return {
    orderId: 'order-1',
    orderNumber: 'WO-1',
    bayId: 'bay-1',
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    scheduledStartAt: startIso,
    scheduledEndAt: endIso,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-1' },
  } as PlannerBooking
}

const cases = [
  { name: '16:30–20:30 on Tuesday ends after closing', start: '2026-12-08T15:30:00.000Z', hours: 4, outside: true },
  { name: '09:00–13:00 on Tuesday is inside opening hours', start: '2026-12-08T08:00:00.000Z', hours: 4, outside: false },
  { name: 'a closed Wednesday', start: '2026-12-09T08:00:00.000Z', hours: 1, outside: true },
]

// Same windows through the create sheet check and the drag & drop check (AUT-2063).
describe.each(cases)('outside opening hours: $name', ({ start, hours, outside }) => {
  const end = new Date(new Date(start).getTime() + hours * 3_600_000).toISOString()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T09:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('create sheet flags it as expected', () => {
    const { result } = renderHook(() =>
      usePlannerSlotChecks({
        bookings: [],
        employeesAway: [],
        openings,
        holidays: [],
        timezone: TZ,
        bayId: 'bay-1',
        mechanicId: null,
        startAt: start,
        endAt: end,
      }),
    )
    expect(result.current.outsideHours).toBe(outside)
  })

  it('drag and drop asks the same question', () => {
    const performReschedule = vi.fn().mockResolvedValue(true)
    const dragged = booking('2026-12-02T08:00:00.000Z', new Date(new Date('2026-12-02T08:00:00.000Z').getTime() + hours * 3_600_000).toISOString())
    const { result } = renderHook(() =>
      usePlannerDragAndDrop({
        bookings: [dragged],
        openings,
        holidays: [],
        employeesAway: [],
        plannerTimezone: TZ,
        t,
        performReschedule,
      }),
    )
    act(() => {
      result.current.handleDragEnd({
        active: { id: 'order-1', data: { current: {} } },
        over: { id: `planner-slot-bay-1__${start}` },
      } as unknown as DragEndEvent)
    })
    expect(result.current.pendingOutsideHours !== null).toBe(outside)
    expect(performReschedule).toHaveBeenCalledTimes(outside ? 0 : 1)
  })

})

describe.each(cases.filter((row) => row.outside))('outside opening hours, confirmed: $name', ({ start, hours }) => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T09:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('AUT-4121: a confirmed question sends the appointment seen at drop time', () => {
    const performReschedule = vi.fn().mockResolvedValue(true)
    const atDrop = booking('2026-12-02T08:00:00.000Z', new Date(new Date('2026-12-02T08:00:00.000Z').getTime() + hours * 3_600_000).toISOString())
    const changed = { ...atDrop, scheduledStartAt: '2026-12-03T08:00:00.000Z' }
    const { result, rerender } = renderHook(
      (current) =>
        usePlannerDragAndDrop({
          bookings: [current],
          openings,
          holidays: [],
          employeesAway: [],
          plannerTimezone: TZ,
          t,
          performReschedule,
        }),
      { initialProps: atDrop },
    )
    act(() => {
      result.current.handleDragEnd({
        active: { id: 'order-1', data: { current: {} } },
        over: { id: `planner-slot-bay-1__${start}` },
      } as unknown as DragEndEvent)
    })
    rerender(changed)
    act(() => result.current.confirmOutsideHours())

    expect(performReschedule.mock.calls[0]?.[4]).toMatchObject({ startIso: atDrop.scheduledStartAt })
  })
})
