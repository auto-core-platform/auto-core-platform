import * as React from 'react'
import {
  persistPlannerRowMode,
  readPlannerRowMode,
  type PlannerRowMode,
} from '@/features/workshop/planner/planner-view-mode'

export function usePlannerRowMode(): [PlannerRowMode, (mode: PlannerRowMode) => void] {
  const [rowMode, setRowMode] = React.useState<PlannerRowMode>(readPlannerRowMode)

  React.useEffect(() => {
    persistPlannerRowMode(rowMode)
  }, [rowMode])

  return [rowMode, setRowMode]
}
