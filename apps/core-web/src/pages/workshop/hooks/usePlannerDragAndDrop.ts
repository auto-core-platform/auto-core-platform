import * as React from 'react'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import {
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { resolvePlannerDrop } from '@/features/workshop/planner/planner-drag-reschedule'
import type { PlannerMoveMechanicConflict } from '@/features/workshop/planner/planner-mechanic-check'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { usePlannerDragTarget } from './usePlannerDragTarget'
import { useDndSensors } from '@/hooks/useDndSensors'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

export function usePlannerDragAndDrop(params: {
  bookings: PlannerBooking[]
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  employeesAway: PlannerEmployeeAway[]
  plannerTimezone: string
  t: TFunction<'workshop'>
  bays?: Array<{ id: string; name: string }>
  performReschedule: (orderId: string, bayId: string, startIso: string, durationMs: number) => Promise<boolean>
}) {
  const [activeBookingId, setActiveBookingId] = React.useState<string | null>(null)
  const [moveConflict, setMoveConflict] = React.useState<PlannerMoveMechanicConflict | null>(null)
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
      const outcome = resolvePlannerDrop(booking, String(over.id), {
        bookings: params.bookings,
        openings: params.openings,
        holidays: params.holidays,
        employeesAway: params.employeesAway,
        timezone: params.plannerTimezone,
      })
      if (outcome?.kind === 'closed') {
        toast.warning(
          params.t('planner.page.closedDayDrop', {
            date: formatDateLabel(outcome.date, params.plannerTimezone),
          }),
        )
      } else if (outcome?.kind === 'conflict') {
        setMoveConflict(outcome.conflict)
      } else if (outcome) {
        const { orderId: id, bayId, startIso, durationMs } = outcome.request
        void params.performReschedule(id, bayId, startIso, durationMs)
      }
    },
    [params, setTargetLabel],
  )

  const clearMoveConflict = React.useCallback(() => setMoveConflict(null), [])

  return { performReschedule: params.performReschedule, moveConflict, clearMoveConflict, sensors, activeBooking, targetLabel, handleDragStart, handleDragOver, handleDragCancel, handleDragEnd }
}
