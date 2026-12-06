import * as React from 'react'
import {
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { resolvePlannerDragReschedule } from '@/features/workshop/planner/planner-drag-reschedule'
import { usePlannerDragTarget } from './usePlannerDragTarget'
import { useDndSensors } from '@/hooks/useDndSensors'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

export function usePlannerDragAndDrop(params: {
  bookings: PlannerBooking[]
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  plannerTimezone: string
  bays?: Array<{ id: string; name: string }>
  performReschedule: (orderId: string, bayId: string, startIso: string, durationMs: number) => void
}) {
  const [activeBookingId, setActiveBookingId] = React.useState<string | null>(null)
  const { targetLabel, setTargetLabel, handleDragOver } = usePlannerDragTarget(params)
  const sensors = useDndSensors({ enableKeyboard: false })

  const activeBooking = activeBookingId
    ? params.bookings.find((booking) => booking.orderId === activeBookingId) ?? null
    : null

  const handleDragStart = React.useCallback((event: DragStartEvent) => {
    setActiveBookingId(String(event.active.data?.current?.orderId ?? event.active.id))
  }, [])

  const handleDragCancel = React.useCallback(() => {
    setActiveBookingId(null)
    setTargetLabel(null)
  }, [setTargetLabel])

  const handleDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      setActiveBookingId(null)
      setTargetLabel(null)
      const { active, over } = event
      if (!over) return

      const orderId = String(active.data?.current?.orderId ?? active.id)
      const booking = params.bookings.find((row) => row.orderId === orderId)
      const request = booking
        ? resolvePlannerDragReschedule(
            booking,
            String(over.id),
            params.openings,
            params.holidays,
            params.plannerTimezone,
          )
        : null
      if (!request) return

      params.performReschedule(request.orderId, request.bayId, request.startIso, request.durationMs)
    },
    [params, setTargetLabel],
  )

  return { sensors, activeBooking, targetLabel, handleDragStart, handleDragOver, handleDragCancel, handleDragEnd }
}
