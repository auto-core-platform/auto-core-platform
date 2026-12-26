import { lazy, Suspense } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { ACTION_DIALOG_SEARCH_PARAM } from '@/features/actions/use-action-dialog-param'

const StaffTaskDialogHost = lazy(() =>
  import('./StaffTaskDialogHost').then((module) => ({ default: module.StaffTaskDialogHost })),
)

const DIALOG_ACTIONS: ReadonlySet<string> = new Set([ENTITY_ACTION_IDS.taskCreate, ENTITY_ACTION_IDS.taskCallback])

/** Mounted in the shell. Loads the task dialog only when the URL asks for it, to keep it out of the startup bundle. */
export function StaffTaskDialogGate() {
  const [searchParams] = useSearchParams()
  if (!DIALOG_ACTIONS.has(searchParams.get(ACTION_DIALOG_SEARCH_PARAM) ?? '')) return null
  return (
    <Suspense fallback={null}>
      <StaffTaskDialogHost />
    </Suspense>
  )
}
