import { lazy, Suspense } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { StaffTaskRecordLink, StaffTaskLinkType } from '@/api/staff-tasks'
import { useAccess } from '@/access/use-access'
import { parseGlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { ACTION_DIALOG_SEARCH_PARAM } from '@/features/actions/use-action-dialog-param'
import { canCreateStaffTask, STAFF_TASK_DIALOG_ACTION_IDS } from '@/features/actions/staff-task-actions'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'

const TaskCreateDialog = lazy(() => import('./TaskCreateDialog').then((module) => ({ default: module.TaskCreateDialog })))

const LINKABLE: ReadonlySet<string> = new Set<StaffTaskLinkType>([
  'customer',
  'vehicle',
  'workshop_order',
  'invoice',
  'sales_order',
  'vehicle_sale',
])

/** The record of the current page, if a task can link to it. */
export function staffTaskLinksForPath(pathname: string): StaffTaskRecordLink[] {
  const ref = parseGlobalSearchRecordRef(pathname)
  return ref && ref.id && LINKABLE.has(ref.entity) ? [{ type: ref.entity as StaffTaskLinkType, id: ref.id }] : []
}

/** Opens the create dialog for `?action=task.create|task.callback` on any page (buttons and Cmd+K). */
export function StaffTaskDialogHost() {
  const access = useAccess()
  const { pathname } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const action = searchParams.get(ACTION_DIALOG_SEARCH_PARAM)
  if (!STAFF_TASK_DIALOG_ACTION_IDS.some((id) => id === action) || !canCreateStaffTask(access)) return null

  const close = () =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.delete(ACTION_DIALOG_SEARCH_PARAM)
        return next
      },
      { replace: true },
    )

  return (
    <LazyNamespaceContentGate namespaces={['tasks']}>
      <Suspense fallback={null}>
        <TaskCreateDialog
          kind={action === ENTITY_ACTION_IDS.taskCallback ? 'CALLBACK' : 'TASK'}
          links={staffTaskLinksForPath(pathname)}
          onClose={close}
        />
      </Suspense>
    </LazyNamespaceContentGate>
  )
}
