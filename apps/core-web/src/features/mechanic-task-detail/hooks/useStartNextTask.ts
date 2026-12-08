import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useStartTask } from '@/api/mechanic'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

/** One-tap handoff: starts the given task and opens it. */
export function useStartNextTask() {
  const navigate = useNavigate()
  const startTask = useStartTask()

  const startNext = async (nextTaskId: string) => {
    try {
      await startTask.mutateAsync({ taskId: nextTaskId })
      toast.success(i18n.t('mechanic.taskDetail.lifecycle.toast.taskStarted', { ns: 'workshop' }))
      navigate(`/mechanic/tasks/${nextTaskId}`)
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, i18n.t('mechanic.taskDetail.lifecycle.toast.taskStartFailed', { ns: 'workshop' })),
      )
    }
  }

  return { startNext, pending: startTask.isPending }
}
