import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useStaffTaskResult } from '@/api/staff-task-result'
import { useTakeStaffTask, type StaffTask } from '@/api/staff-tasks'
import { useAccess } from '@/access/use-access'
import { createStaffTaskPaletteActions, type StaffTaskRowContext } from '@/features/actions/staff-task-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { TaskNotReachedDialog, TaskReassignDialog } from './TaskRowDialogs'

type OpenDialog = { type: 'notReached' | 'reassign'; task: StaffTask } | null

/**
 * The row actions of the tasks of one card: the context for the row buttons, the same actions in Cmd+K for every task
 * the card shows, and their dialogs.
 */
export function useTaskRowActions(tasks: readonly StaffTask[]) {
  const { t } = useTranslation('tasks')
  const access = useAccess()
  const { mutateAsync: take } = useTakeStaffTask()
  const { mutateAsync: recordResult } = useStaffTaskResult()
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const context = useMemo<StaffTaskRowContext>(() => {
    const run = async (write: () => Promise<unknown>, success: string) => {
      try {
        await write()
        toast.success(success)
      } catch (error) {
        toast.error(getErrorMessage(error, t('toasts.failed')))
      }
    }
    return {
      onTake: (task) => run(() => take(task.id), t('toasts.taken')),
      onReached: (task) => run(() => recordResult({ id: task.id, result: 'REACHED' }), t('toasts.done')),
      onDone: (task) => run(() => recordResult({ id: task.id, result: 'DONE' }), t('toasts.done')),
      onNotReached: (task) => setDialog({ type: 'notReached', task }),
      onReassign: (task) => setDialog({ type: 'reassign', task }),
    }
  }, [t, take, recordResult])
  const definitions = useMemo(() => createStaffTaskPaletteActions(t), [t])
  const record = useMemo(() => ({ tasks }), [tasks])
  usePublishPageActions(definitions, record, context, access)

  const dialogs = (
    <>
      {dialog?.type === 'notReached' ? <TaskNotReachedDialog task={dialog.task} onClose={() => setDialog(null)} /> : null}
      {dialog?.type === 'reassign' ? <TaskReassignDialog task={dialog.task} onClose={() => setDialog(null)} /> : null}
    </>
  )
  return { context, dialogs }
}
