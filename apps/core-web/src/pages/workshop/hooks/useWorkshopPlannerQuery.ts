import { useMemo } from 'react'
import { useWorkshopPlanner, useWorkshopSettings, type PlannerGridResponse } from '@/api/workshop'
import {
  buildPlannerDaySlots,
  buildPlannerPageSubtitle,
  buildPlannerWeekDates,
  computePlannerQueryRange,
  resolvePlannerDayHours,
  shouldShowPlannerClosedDay,
} from '@/features/workshop/planner/planner-page-layout'
import type { PlannerViewMode } from '@/components/workshop/planner/PlannerViewToggle'
import { usePlannerAnchorDate } from './usePlannerAnchorDate'

const EMPTY_PLANNER_LISTS = {
  bays: [],
  openings: [],
  holidays: [],
  bookings: [],
  employeesAway: [],
  mechanicDays: [],
  onlineRequests: [],
  unassignedOrders: [],
  unassignedTotal: 0,
} satisfies Pick<
  PlannerGridResponse,
  'bays' | 'openings' | 'holidays' | 'bookings' | 'employeesAway' | 'mechanicDays' | 'onlineRequests' | 'unassignedOrders' | 'unassignedTotal'
>

export function useWorkshopPlannerQuery(viewMode: PlannerViewMode, options: { allDatedUnassigned?: boolean; serviceAdvisor?: string } = {}) {
  const { data: settings } = useWorkshopSettings()
  const { anchorDate, setAnchorDate, shiftAnchor } = usePlannerAnchorDate(settings?.timezone)

  const timezone = settings?.timezone ?? 'Europe/Vienna'
  const { from, to, weekStart } = computePlannerQueryRange(viewMode, anchorDate, timezone)
  const { data: plannerData, isPlaceholderData, isLoading, isError, refetch } = useWorkshopPlanner(
    from,
    to,
    undefined,
    options.allDatedUnassigned,
    options.serviceAdvisor,
  )
  const advisorOrderIds = plannerData?.serviceAdvisorOrderIds
  // Until the answer for the chosen person is there, nothing is pale.
  const advisorAnswered = options.serviceAdvisor !== undefined && plannerData !== undefined && !isPlaceholderData
  const adviserFocus = useMemo(() => (advisorAnswered ? new Set(advisorOrderIds) : null), [advisorAnswered, advisorOrderIds])

  const plannerTimezone = plannerData?.timezone ?? timezone
  const slotMinutes = plannerData?.slotMinutes ?? 30
  const { bays, openings, holidays, bookings, employeesAway, mechanicDays, onlineRequests, unassignedOrders, unassignedTotal } =
    { ...EMPTY_PLANNER_LISTS, ...plannerData }

  const dayHours = resolvePlannerDayHours(viewMode, anchorDate, openings, holidays)

  return {
    anchorDate,
    queryRange: { from, to },
    setAnchorDate,
    loadedRange: { from, to },
    isLoaded: Boolean(plannerData),
    shiftAnchor,
    isLoading,
    hasLoadError: isError && !plannerData,
    retryLoad: () => void refetch(),
    bays,
    openings,
    holidays,
    bookings,
    employeesAway,
    mechanicDays,
    onlineRequests,
    unassignedOrders,
    unassignedTotal,
    /** AUT-4906: orders of the chosen service advisor; null without the filter. */
    adviserFocus,
    plannerTimezone,
    subtitle: buildPlannerPageSubtitle(viewMode, anchorDate, weekStart, plannerTimezone),
    weekDates: buildPlannerWeekDates(weekStart),
    daySlots: buildPlannerDaySlots(
      viewMode,
      dayHours,
      slotMinutes,
      plannerTimezone,
      anchorDate,
    ),
    dayHours,
    showClosedDay: shouldShowPlannerClosedDay(viewMode, dayHours, bays.length),
  }
}
