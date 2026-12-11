import * as React from 'react'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import {
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { resolvePlannerDrop, type PlannerRescheduleRequest } from '@/features/workshop/planner/planner-drag-reschedule'
import { outsideOpeningHours, type OutsideHoursInfo } from '@/features/workshop/planner/planner-hours'
import type { PlannerMoveMechanicConflict } from '@/features/workshop/planner/planner-mechanic-check'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { usePlannerDragTarget } from './usePlannerDragTarget'
import { useDndSensors } from '@/hooks/useDndSensors'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

export type PendingOutsideHoursDrop = {
  request: PlannerRescheduleRequest
  startAt: Date
  endAt: Date
  hours: OutsideHoursInfo
  /** Mechanic question still to ask after the outside-hours question is confirmed. */
  conflict?: PlannerMoveMechanicConflict
}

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
  const [pendingOutsideHours, setPendingOutsideHours] = React.useState<PendingOutsideHoursDrop | null>(null)
  const { targetLabel, blockedLabel, setTargetLabel, handleDragOver } = usePlannerDragTarget(params)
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
      } else if (outcome) {
        const conflict = outcome.kind === 'conflict' ? outcome.conflict : undefined
        const request: PlannerRescheduleRequest = outcome.kind === 'conflict' ? outcome.conflict : outcome.request
        const startAt = new Date(request.startIso)
        const endAt = new Date(startAt.getTime() + request.durationMs)
        const hours = outsideOpeningHours(startAt, endAt, params.openings, params.holidays, params.plannerTimezone)
        if (hours) {
          setPendingOutsideHours({ request, startAt, endAt, hours, conflict })
        } else if (conflict) {
          setMoveConflict(conflict)
        } else {
          void params.performReschedule(request.orderId, request.bayId, request.startIso, request.durationMs)
        }
      }
    },
    [params, setTargetLabel],
  )

  const clearMoveConflict = React.useCallback(() => setMoveConflict(null), [])

  const confirmOutsideHours = React.useCallback(() => {
    if (!pendingOutsideHours) return
    const { request, conflict } = pendingOutsideHours
    setPendingOutsideHours(null)
    if (conflict) setMoveConflict(conflict)
    else void params.performReschedule(request.orderId, request.bayId, request.startIso, request.durationMs)
  }, [params, pendingOutsideHours])

  const cancelOutsideHours = React.useCallback(() => setPendingOutsideHours(null), [])

  return {
    performReschedule: params.performReschedule,
    moveConflict,
    clearMoveConflict,
    pendingOutsideHours,
    confirmOutsideHours,
    cancelOutsideHours,
    sensors,
    activeBooking,
    targetLabel,
    blockedLabel,
    handleDragStart,
    handleDragOver,
    handleDragCancel,
    handleDragEnd,
  }
}
