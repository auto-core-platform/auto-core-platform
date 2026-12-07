import * as React from 'react'
import type { DragOverEvent } from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import { plannerDragTargetLabel } from '@/features/workshop/planner/planner-drag-target'
import type { components } from '@/api/generated/openapi'

export function usePlannerDragTarget(params: {
  bookings: PlannerBooking[]
  openings: components['schemas']['WorkshopOpeningHourDto'][]
  holidays: components['schemas']['PlannerHolidayDto'][]
  plannerTimezone: string
  bays?: Array<{ id: string; name: string }>
}) {
  const [targetLabel, setTargetLabel] = React.useState<string | null>(null)
  const handleDragOver = React.useCallback(
    (event: DragOverEvent) => {
      const orderId = String(event.active.data?.current?.orderId ?? event.active.id)
      setTargetLabel(
        plannerDragTargetLabel({
          booking: params.bookings.find((row) => row.orderId === orderId),
          overId: event.over ? String(event.over.id) : null,
          bays: params.bays ?? [],
          openings: params.openings,
          holidays: params.holidays,
          timezone: params.plannerTimezone,
        }),
      )
    },
    [params],
  )
  return { targetLabel, setTargetLabel, handleDragOver }
}
