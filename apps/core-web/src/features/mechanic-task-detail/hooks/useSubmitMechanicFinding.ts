import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSubmitMechanicFinding as useSubmitMechanicFindingMutation } from '@/api/mechanic'
import { generateId } from '@/lib/id'
import { getErrorMessage } from '@/lib/error-utils'

type UseSubmitMechanicFindingOptions = {
  taskId: string
  disabled: boolean
  hasNotes: boolean
  notesValue?: string
  /** Latest finding already stored on the server (task detail), if any. */
  serverFinding?: SentFinding | null
  refetchTask?: () => Promise<unknown>
  flushAndSaveNotes: () => Promise<void>
}

export type SentFinding = { text: string; sentAt: string; status: string }

/** The newer of the just-sent finding and the one the server reports. */
function pickCurrentFinding(
  local: SentFinding | null,
  server: SentFinding | null,
): SentFinding | null {
  if (!local) return server
  if (!server) return local
  return local.sentAt > server.sentAt ? local : server
}

export function useSubmitMechanicFinding({
  taskId,
  disabled,
  hasNotes,
  notesValue = '',
  serverFinding = null,
  refetchTask,
  flushAndSaveNotes,
}: UseSubmitMechanicFindingOptions) {
  const { t } = useTranslation('workshop')
  const mutation = useSubmitMechanicFindingMutation()
  const commandIdRef = useRef<string | null>(null)

  const [sent, setSent] = useState<SentFinding | null>(null)

  const current = pickCurrentFinding(sent, serverFinding)
  const unchangedSinceSent =
    current !== null && current.text === notesValue.trim()
  const canSubmit =
    !disabled && hasNotes && !mutation.isPending && !unchangedSinceSent

  const submit = async () => {
    if (!canSubmit) return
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
      const response = await mutation.mutateAsync({
        taskId,
        payload: {
          command_id: commandId,
        },
      })
      commandIdRef.current = null
      setSent({
        text: notesValue.trim(),
        sentAt: response?.createdAt ?? new Date().toISOString(),
        status: response?.status ?? 'PENDING',
      })
      toast.success(t('mechanic.taskDetail.finding.toast.sentToAdvisor'))
      void refetchTask?.()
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
    sentFinding: current ? { sentAt: current.sentAt, status: current.status } : null,
    submitFindingError: mutation.error,
  }
}
