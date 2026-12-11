import * as React from 'react'
import type { TFunction } from 'i18next'
import type { DragOverEvent } from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { plannerDragTargetLabel } from '@/features/workshop/planner/planner-drag-target'
import { resolvePlannerDragReschedule } from '@/features/workshop/planner/planner-drag-reschedule'
import { plannerDragBlocker } from '@/features/workshop/planner/planner-bay-occupied'
import type { components } from '@/api/generated/openapi'

export function usePlannerDragTarget(params: {
  bookings: PlannerBooking[]
  openings: components['schemas']['WorkshopOpeningHourDto'][]
  holidays: components['schemas']['PlannerHolidayDto'][]
  plannerTimezone: string
  bays?: Array<{ id: string; name: string }>
  t: TFunction<'workshop'>
}) {
  const [targetLabel, setTargetLabelState] = React.useState<string | null>(null)
  const [blockedLabel, setBlockedLabel] = React.useState<string | null>(null)
  const setTargetLabel = React.useCallback((label: string | null) => {
    setTargetLabelState(label)
    if (label === null) setBlockedLabel(null)
  }, [])
  const handleDragOver = React.useCallback(
    (event: DragOverEvent) => {
      const orderId = String(event.active.data?.current?.orderId ?? event.active.id)
      const booking = params.bookings.find((row) => row.orderId === orderId)
      const request =
        booking && event.over
          ? resolvePlannerDragReschedule(booking, String(event.over.id), params.openings, params.holidays, params.plannerTimezone)
          : null
      const blocker = request ? plannerDragBlocker(params.bookings, request) : null
      setBlockedLabel(blocker ? params.t('planner.page.dragOccupied', { orderNumber: blocker }) : null)
      setTargetLabel(
        plannerDragTargetLabel({
          booking,
          overId: event.over ? String(event.over.id) : null,
          bays: params.bays ?? [],
          openings: params.openings,
          holidays: params.holidays,
          timezone: params.plannerTimezone,
        }),
      )
    },
    [params, setTargetLabel],
  )
  return { targetLabel, blockedLabel, setTargetLabel, handleDragOver }
}
