import * as React from 'react'
import type { PlannerExtendHandler } from '@/components/workshop/planner/planner-extend'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { usePlannerCreateSheet } from './usePlannerCreateSheet'
import { usePlannerDragAndDrop } from './usePlannerDragAndDrop'
import { usePlannerPendingReschedule } from './usePlannerPendingReschedule'
import { usePlannerViewMode } from './usePlannerViewMode'
import { useWorkshopPlannerQuery } from './useWorkshopPlannerQuery'

export function useWorkshopPlannerPage() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [viewMode, setViewMode] = usePlannerViewMode()
  const query = useWorkshopPlannerQuery(viewMode)
  const rescheduleContext = React.useMemo(
    () => ({ bookings: query.bookings, bays: query.bays, plannerTimezone: query.plannerTimezone }),
    [query.bookings, query.bays, query.plannerTimezone],
  )
  const { performReschedule, pendingMoves } = usePlannerPendingReschedule(t, rescheduleContext)

  const extendBooking = React.useCallback<PlannerExtendHandler>(
    (booking, endIso) => {
      const durationMs = Date.parse(endIso) - Date.parse(booking.scheduledStartAt)
      performReschedule(booking.orderId, booking.bayId, booking.scheduledStartAt, durationMs)
    },
    [performReschedule],
  )

  const createSheet = usePlannerCreateSheet({
    openings: query.openings,
    holidays: query.holidays,
    plannerTimezone: query.plannerTimezone,
  })

  const drag = usePlannerDragAndDrop({
    bookings: query.bookings,
    openings: query.openings,
    holidays: query.holidays,
    plannerTimezone: query.plannerTimezone,
    t,
    bays: query.bays,
    performReschedule,
  })

  function showDay(date: string) {
    query.setAnchorDate(date)
    setViewMode('day')
  }

  return {
    t,
    navigate,
    viewMode,
    setViewMode,
    showDay,
    pendingMoves,
    extendBooking,
    createSheet,
    drag,
    ...query,
  }
}
