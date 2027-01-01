import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { usePlannerCreateSheet } from './usePlannerCreateSheet'
import { usePlannerDragAndDrop } from './usePlannerDragAndDrop'
import { usePlannerBayFitMove } from './usePlannerBayFitMove'
import { usePlannerDurationChange } from './usePlannerDurationChange'
import { usePlannerPendingReschedule } from './usePlannerPendingReschedule'
import { usePlannerRescheduleNotice } from './usePlannerRescheduleNotice'
import { persistPlannerViewMode } from '@/features/workshop/planner/planner-view-mode'
import { usePlannerViewMode } from './usePlannerViewMode'
import { usePlannerRowMode } from './usePlannerRowMode'
import { usePlannerAdvisor } from './usePlannerAdvisor'
import { useWorkshopPlannerQuery } from './useWorkshopPlannerQuery'

export function useWorkshopPlannerPage() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [, setSearchParams] = useSearchParams()
  const [viewMode, setViewMode] = usePlannerViewMode()
  const [rowMode, setRowMode] = usePlannerRowMode()
  const { advisor, setAdvisor } = usePlannerAdvisor()
  const query = useWorkshopPlannerQuery(viewMode, { serviceAdvisor: advisor })
  const rescheduleContext = React.useMemo(
    () => ({ bookings: query.bookings, bays: query.bays, plannerTimezone: query.plannerTimezone }),
    [query.bookings, query.bays, query.plannerTimezone],
  )
  const { performReschedule, pendingMoves } = usePlannerPendingReschedule(t, rescheduleContext)

  const rescheduleNotice = usePlannerRescheduleNotice(query.bookings, performReschedule)

  const createSheet = usePlannerCreateSheet({
    openings: query.openings,
    holidays: query.holidays,
    plannerTimezone: query.plannerTimezone,
  })

  const bayFitContext = React.useMemo(
    () => ({
      bookings: query.bookings,
      bays: query.bays,
      onlineRequests: query.onlineRequests,
      loadedRange: query.isLoaded ? { from: query.queryRange.from, to: query.queryRange.to } : null,
    }),
    [query.bookings, query.bays, query.onlineRequests, query.isLoaded, query.queryRange.from, query.queryRange.to],
  )
  const performDrop = usePlannerBayFitMove(bayFitContext, t, rescheduleNotice.performRescheduleWithNotice)

  const drag = usePlannerDragAndDrop({
    bookings: query.bookings,
    openings: query.openings,
    holidays: query.holidays,
    employeesAway: query.employeesAway,
    plannerTimezone: query.plannerTimezone,
    t,
    bays: query.bays,
    performReschedule: performDrop,
  })

  const extendBooking = usePlannerDurationChange({
    bookings: query.bookings,
    employeesAway: query.employeesAway,
    openings: query.openings,
    holidays: query.holidays,
    loaded: query.loadedRange,
    plannerTimezone: query.plannerTimezone,
    t,
    applyOutcome: drag.applyOutcome,
  })

  // One URL write: two separate updates would each start from the same old params and drop one.
  function showDay(date: string) {
    persistPlannerViewMode('day')
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.set('date', date)
        next.set('view', 'day')
        return next
      },
      { replace: true },
    )
  }

  return {
    t,
    navigate,
    viewMode,
    setViewMode,
    rowMode,
    setRowMode,
    advisor,
    setAdvisor,
    showDay,
    pendingMoves,
    extendBooking,
    rescheduleNotice,
    createSheet,
    drag,
    ...query,
  }
}
