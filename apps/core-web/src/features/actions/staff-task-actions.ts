import { CheckCheck, ClipboardPlus, Hand, PhoneCall, PhoneOff, PhoneOutgoing, UserRoundPen } from 'lucide-react'
import type { TFunction } from 'i18next'

import type { StaffTask } from '@/api/staff-tasks'
import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'
import { openRecordActionDialog, type RecordActionNavigation } from './customer-vehicle-page-actions'

export const STAFF_TASK_DIALOG_ACTION_IDS = [ids.taskCreate, ids.taskCallback] as const

export type StaffTaskRowContext = {
  onTake: (task: StaffTask) => unknown
  onReached: (task: StaffTask) => unknown
  onNotReached: (task: StaffTask) => unknown
  onDone: (task: StaffTask) => unknown
  onReassign: (task: StaffTask) => unknown
}

export const canCreateStaffTask = (access: Access | null | undefined) => can(access, 'task.create')
const canWorkStaffTask = (access: Access | null | undefined) => can(access, 'task.update')

/** "Aufgabe" and "Rückruf" on a page: both open the global dialog, which fills in the link of the current page. */
export function createStaffTaskPageActions(t: TFunction<'tasks'>) {
  const open = (
    id: (typeof STAFF_TASK_DIALOG_ACTION_IDS)[number],
    label: string,
    icon: typeof PhoneCall,
  ): EntityActionDefinition<Record<string, never>, RecordActionNavigation> => ({
    id,
    kind: 'dialog',
    label,
    icon,
    isAllowed: canCreateStaffTask,
    isEnabled: () => true,
    run: (_record, navigation) => openRecordActionDialog(navigation.location?.pathname ?? '/', id, navigation),
  })
  return {
    create: open(ids.taskCreate, t('buttons.task'), ClipboardPlus),
    callback: open(ids.taskCallback, t('buttons.callback'), PhoneCall),
  }
}

const isOpenFor = (task: StaffTask) => task.status === 'OPEN'

/** The one-tap actions of a task row. A callback has call results, a plain task only "Erledigt". */
export function createStaffTaskRowActions(t: TFunction<'tasks'>) {
  const row = (
    id: string,
    label: string,
    icon: typeof PhoneCall,
    isEnabled: (task: StaffTask) => boolean,
    run: (task: StaffTask, context: StaffTaskRowContext) => unknown,
  ): EntityActionDefinition<StaffTask, StaffTaskRowContext> => ({
    id,
    kind: 'run',
    label,
    icon,
    isAllowed: canWorkStaffTask,
    isEnabled: (task) => isOpenFor(task) && isEnabled(task),
    run: (task, context) => {
      void run(task, context)
    },
  })
  const isCallback = (task: StaffTask) => task.kind === 'CALLBACK'
  return {
    take: row(ids.taskTake, t('buttons.take'), Hand, (task) => task.can_take, (task, c) => c.onTake(task)),
    reached: row(ids.taskReached, t('buttons.reached'), PhoneOutgoing, isCallback, (task, c) => c.onReached(task)),
    notReached: row(ids.taskNotReached, t('buttons.notReached'), PhoneOff, isCallback, (task, c) => c.onNotReached(task)),
    done: row(ids.taskDone, t('buttons.done'), CheckCheck, () => true, (task, c) => c.onDone(task)),
    reassign: row(ids.taskReassign, t('buttons.reassign'), UserRoundPen, () => true, (task, c) => c.onReassign(task)),
  }
}
