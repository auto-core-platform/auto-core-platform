import { PLANNER_CREATE_DIALOG_ACTION_IDS } from '@/components/global-search/global-search-quick-actions-data'
import { useSearchParams } from 'react-router-dom'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { parseCreatePrefillParams } from '@/features/workshop/planner/free-slots'
import type { PlannerCreatePrefill } from './PlannerCreateSheet'

type PlannerCreateUrlOpenerProps = {
  setPrefill: (prefill: PlannerCreatePrefill | null) => void
  setOpen: (open: boolean) => void
}

/**
 * Opens the create sheet for `/workshop/planner?action=create`, the target of Cmd+K and the phone Create button.
 * With `bayId`, `start` and `end` (a free-slot link) the sheet opens prefilled; otherwise it stays blank.
 */
export function PlannerCreateUrlOpener({ setPrefill, setOpen }: PlannerCreateUrlOpenerProps) {
  const [searchParams] = useSearchParams()
  useActionParamOpen(PLANNER_CREATE_DIALOG_ACTION_IDS, () => {
    setPrefill(parseCreatePrefillParams(searchParams))
    setOpen(true)
  })
  return null
}
