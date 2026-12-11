import * as React from 'react'
import type { PlannerExtendHandler } from '@/components/workshop/planner/planner-extend'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { usePlannerCreateSheet } from './usePlannerCreateSheet'
import { usePlannerDragAndDrop } from './usePlannerDragAndDrop'
import { usePlannerPendingReschedule } from './usePlannerPendingReschedule'
import { usePlannerViewMode } from './usePlannerViewMode'
import { usePlannerRowMode } from './usePlannerRowMode'
import { useWorkshopPlannerQuery } from './useWorkshopPlannerQuery'

export function useWorkshopPlannerPage() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [viewMode, setViewMode] = usePlannerViewMode()
  const [rowMode, setRowMode] = usePlannerRowMode()
  const query = useWorkshopPlannerQuery(viewMode)
  const [searchParams] = useSearchParams()
  const hasDateAndBay = !!searchParams.get('date') && !!searchParams.get('bayId')
  React.useEffect(() => {
    // A capacity cell link names one day: show that day, not the remembered week view.
    if (hasDateAndBay) setViewMode('day')
  }, [hasDateAndBay, setViewMode])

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
    rowMode,
    setRowMode,
    showDay,
    pendingMoves,
    extendBooking,
    createSheet,
    drag,
    ...query,
  }
}
