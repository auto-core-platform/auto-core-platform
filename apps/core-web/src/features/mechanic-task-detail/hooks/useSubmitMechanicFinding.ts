import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSubmitMechanicFinding as useSubmitMechanicFindingMutation } from '@/api/mechanic'
import { generateId } from '@/lib/id'
import { getErrorMessage } from '@/lib/error-utils'

type UseSubmitMechanicFindingOptions = {
  taskId: string
  disabled: boolean
  hasNotes: boolean
  mediaIds?: string[]
  /** Photos currently attached; these (and only these) count as sent on success. */
  attachedIds?: string[]
  uploading?: boolean
  onSent?: (sentIds: string[]) => void
  flushAndSaveNotes: () => Promise<void>
}

export function useSubmitMechanicFinding({
  taskId,
  disabled,
  hasNotes,
  mediaIds,
  attachedIds = [],
  uploading = false,
  onSent,
  flushAndSaveNotes,
}: UseSubmitMechanicFindingOptions) {
  const { t } = useTranslation('workshop')
  const mutation = useSubmitMechanicFindingMutation()
  const commandIdRef = useRef<string | null>(null)

  const canSubmit = !disabled && hasNotes && !uploading && !mutation.isPending

  const submit = async () => {
    if (!canSubmit) return
    const sentIds = attachedIds
    try {
      await flushAndSaveNotes()
    } catch (error) {
      toast.error(
        getErrorMessage(error, t('mechanic.taskDetail.finding.toast.notesSaveFailed')),
      )
      return
    }

    if (!commandIdRef.current) {
      commandIdRef.current = generateId()
    }
    const commandId = commandIdRef.current
    try {
      await mutation.mutateAsync({
        taskId,
        payload: {
          command_id: commandId,
          // Omitted: the server attaches all authorized task media; an empty list attaches none.
          ...(mediaIds === undefined ? {} : { media_ids: mediaIds }),
        },
      })
      commandIdRef.current = null
      onSent?.(sentIds)
      toast.success(t('mechanic.taskDetail.finding.toast.sentToAdvisor'))
    } catch (error) {
      toast.error(
        getErrorMessage(error, t('mechanic.taskDetail.finding.toast.sendFailed')),
      )
    }
  }

  return {
    submitFinding: submit,
    submitFindingPending: mutation.isPending,
    canSubmitFinding: canSubmit,
    submitFindingError: mutation.error,
  }
}
