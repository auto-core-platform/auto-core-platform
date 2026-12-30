import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { fetchWorkshopPlanner, workshopKeys } from '@/api/workshop'
import type { PlannerExtendHandler } from '@/components/workshop/planner/planner-extend'
import { extendBaseIso } from '@/components/workshop/planner/planner-extend'
import { planDurationChange, type DurationCheckData } from '@/features/workshop/planner/planner-duration-check'
import { seenSlot } from '@/features/workshop/planner/planner-schedule-changed'
import { moveDayRange } from '@/features/workshop/reschedule/move-appointment'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import type { usePlannerDragAndDrop } from './usePlannerDragAndDrop'

type Params = DurationCheckData & {
  /** The range the board has loaded; a new end beyond it is checked against freshly loaded days. */
  loaded: { from: string; to: string }
  plannerTimezone: string
  t: TFunction<'workshop'>
  applyOutcome: ReturnType<typeof usePlannerDragAndDrop>['applyOutcome']
}

/** A new end from the card (menu, "Ende wählen" or edge drag), checked like a drag before it is saved. */
export function usePlannerDurationChange(params: Params): PlannerExtendHandler {
  const queryClient = useQueryClient()
  const { bookings, employeesAway, openings, holidays, loaded, plannerTimezone, t, applyOutcome } = params

  return React.useCallback<PlannerExtendHandler>(
    (booking, endIso) => {
      const seen = seenSlot(booking)
      const apply = (data: DurationCheckData) =>
        applyOutcome(planDurationChange(booking, endIso, data, plannerTimezone), seen)
      const from = extendBaseIso(booking)
      const covered =
        Date.parse(endIso) <= Date.parse(from) ||
        (Date.parse(from) >= Date.parse(loaded.from) && Date.parse(endIso) <= Date.parse(loaded.to))
      if (covered) {
        apply({ bookings, employeesAway, openings, holidays })
        return
      }
      const range = moveDayRange({ startAt: from, endAt: endIso }, plannerTimezone)
      void queryClient
        .fetchQuery({
          queryKey: workshopKeys.planner(range.from, range.to),
          queryFn: () => fetchWorkshopPlanner(range.from, range.to),
        })
        .then(apply)
        .catch((error: unknown) => {
          toast.error(getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')))
        })
    },
    [bookings, employeesAway, openings, holidays, loaded, plannerTimezone, t, applyOutcome, queryClient],
  )
}
