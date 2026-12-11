import * as React from 'react'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import {
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { planPlannerDrop } from '@/features/workshop/planner/planner-drop-plan'
import type { OutsideHoursInfo } from '@/features/workshop/planner/planner-hours'
import type { PlannerRescheduleRequest } from '@/features/workshop/planner/planner-drag-reschedule'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { createPlannerDragAnnouncements } from '@/features/workshop/planner/planner-drag-announcements'
import { plannerKeyboardCoordinates } from '@/features/workshop/planner/planner-keyboard-dnd'
import { usePlannerDragTarget } from './usePlannerDragTarget'
import { useDndSensors } from '@/hooks/useDndSensors'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

export type PendingOutsideHoursDrop = {
  request: PlannerRescheduleRequest
  startAt: Date
  endAt: Date
  hours: OutsideHoursInfo
}

export function usePlannerDragAndDrop(params: {
  bookings: PlannerBooking[]
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  plannerTimezone: string
  t: TFunction<'workshop'>
  bays?: Array<{ id: string; name: string }>
  performReschedule: (orderId: string, bayId: string, startIso: string, durationMs: number) => void
}) {
  const [activeBookingId, setActiveBookingId] = React.useState<string | null>(null)
  const [pendingOutsideHours, setPendingOutsideHours] = React.useState<PendingOutsideHoursDrop | null>(null)
  const { targetLabel, blockedLabel, setTargetLabel, handleDragOver } = usePlannerDragTarget(params)
  const sensors = useDndSensors({ keyboardStartCodes: ['Space'], keyboardCoordinateGetter: plannerKeyboardCoordinates })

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
      const outcome = planPlannerDrop({
        booking: params.bookings.find((row) => row.orderId === orderId),
        overId: String(over.id),
        openings: params.openings,
        holidays: params.holidays,
        timezone: params.plannerTimezone,
      })
      if (outcome.kind === 'closedDay') {
        toast.warning(
          params.t('planner.page.closedDayDrop', {
            date: formatDateLabel(outcome.date, params.plannerTimezone),
          }),
        )
      } else if (outcome.kind === 'outsideHours') {
        setPendingOutsideHours(outcome.pending)
      } else if (outcome.kind === 'move') {
        const { request } = outcome
        params.performReschedule(request.orderId, request.bayId, request.startIso, request.durationMs)
      }
    },
    [params, setTargetLabel],
  )

  const announcements = React.useMemo(
    () =>
      createPlannerDragAnnouncements({
        bookings: params.bookings,
        bays: params.bays ?? [],
        openings: params.openings,
        holidays: params.holidays,
        timezone: params.plannerTimezone,
        t: params.t,
      }),
    [params.bookings, params.bays, params.openings, params.holidays, params.plannerTimezone, params.t],
  )

  const confirmOutsideHours = React.useCallback(() => {
    if (!pendingOutsideHours) return
    const { request } = pendingOutsideHours
    setPendingOutsideHours(null)
    params.performReschedule(request.orderId, request.bayId, request.startIso, request.durationMs)
  }, [params, pendingOutsideHours])

  const cancelOutsideHours = React.useCallback(() => setPendingOutsideHours(null), [])

  return { pendingOutsideHours, confirmOutsideHours, cancelOutsideHours, sensors, announcements, activeBooking, targetLabel, blockedLabel, handleDragStart, handleDragOver, handleDragCancel, handleDragEnd }
}
