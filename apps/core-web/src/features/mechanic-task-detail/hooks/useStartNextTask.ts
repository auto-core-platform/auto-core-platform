import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useStartTask } from '@/api/mechanic'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { useTaskUndoToast } from './useTaskUndoToast'

/** One-tap handoff: starts the given task and opens it. */
export function useStartNextTask() {
  const navigate = useNavigate()
  const startTask = useStartTask()
  const showUndoable = useTaskUndoToast()

  const startNext = async (nextTaskId: string) => {
    try {
      await startTask.mutateAsync({ taskId: nextTaskId })
      showUndoable(i18n.t('mechanic.taskDetail.lifecycle.toast.taskStarted', { ns: 'workshop' }), nextTaskId, 'START')
      navigate(`/mechanic/tasks/${nextTaskId}`)
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, i18n.t('mechanic.taskDetail.lifecycle.toast.taskStartFailed', { ns: 'workshop' })),
      )
    }
  }

  return { startNext, pending: startTask.isPending }
}
