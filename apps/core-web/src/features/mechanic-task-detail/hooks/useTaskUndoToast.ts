import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { type MechanicUndoAction, mechanicQueueKeys, undoMechanicTaskAction } from '@/api/mechanic'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

/** AUT-3209: how long a start or a completion offers "Rückgängig". */
export const TASK_UNDO_TOAST_MS = 10_000

/** Shows the success toast of a start or completion; `onUndone` runs after it was taken back. */
export type ShowUndoableSuccess = (
  message: string,
  taskId: string,
  action: MechanicUndoAction,
  onUndone?: () => void,
) => void

export function useTaskUndoToast(): ShowUndoableSuccess {
  const queryClient = useQueryClient()

  return useCallback(
    (message, taskId, action, onUndone) => {
      // Not a mutation hook: the toast outlives the page that showed it.
      const undo = async () => {
        try {
          await undoMechanicTaskAction(taskId, action)
          toast.success(i18n.t('mechanic.taskDetail.lifecycle.toast.undone', { ns: 'workshop' }))
          onUndone?.()
        } catch (error: unknown) {
          toast.error(
            getErrorMessage(error, i18n.t('mechanic.taskDetail.lifecycle.toast.undoFailed', { ns: 'workshop' })),
          )
        } finally {
          await queryClient.invalidateQueries({ queryKey: mechanicQueueKeys.all })
        }
      }

      toast.success(message, {
        duration: TASK_UNDO_TOAST_MS,
        action: {
          label: i18n.t('mechanic.taskDetail.lifecycle.undo', { ns: 'workshop' }),
          onClick: () => void undo(),
        },
        // Gloves: a large target on every width, not only on phones.
        actionButtonStyle: { minHeight: 44, minWidth: 112, justifyContent: 'center' },
      })
    },
    [queryClient],
  )
}
