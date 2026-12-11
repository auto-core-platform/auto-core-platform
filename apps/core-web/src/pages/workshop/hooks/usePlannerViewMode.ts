import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import type { PlannerViewMode } from '@/components/workshop/planner/PlannerViewToggle'
import {
  persistPlannerViewMode,
  readPlannerViewMode,
  resolvePlannerViewMode,
} from '@/features/workshop/planner/planner-view-mode'

export function usePlannerViewMode(): [PlannerViewMode, (mode: PlannerViewMode) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const hasDateAndBay = !!searchParams.get('date') && !!searchParams.get('bayId')
  const viewMode = resolvePlannerViewMode(
    searchParams.get('view'),
    hasDateAndBay,
    readPlannerViewMode(),
  )

  const setViewMode = React.useCallback(
    (mode: PlannerViewMode) => {
      persistPlannerViewMode(mode)
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.set('view', mode)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  return [viewMode, setViewMode]
}
