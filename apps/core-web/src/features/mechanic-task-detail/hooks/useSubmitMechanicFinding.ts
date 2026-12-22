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
  mediaIds?: string[]
  /** Photos currently attached; these (and only these) count as sent on success. */
  attachedIds?: string[]
  uploading?: boolean
  onSent?: (sentIds: string[]) => void
  /** Latest finding already stored on the server (task detail), if any. */
  serverFinding?: SentFinding | null
  refetchTask?: () => Promise<unknown>
  flushAndSaveNotes: (replacement?: string) => Promise<void>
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
  mediaIds,
  attachedIds = [],
  uploading = false,
  onSent,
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
    !disabled && hasNotes && !uploading && !mutation.isPending && !unchangedSinceSent

  const send = async (text: string, replacement?: string) => {
    const sentIds = attachedIds
    try {
      await (replacement === undefined ? flushAndSaveNotes() : flushAndSaveNotes(replacement))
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
          // Omitted: the server attaches all authorized task media; an empty list attaches none.
          ...(mediaIds === undefined ? {} : { media_ids: mediaIds }),
        },
      })
      commandIdRef.current = null
      setSent({
        text,
        sentAt: response?.createdAt ?? new Date().toISOString(),
        status: response?.status ?? 'PENDING',
      })
      onSent?.(sentIds)
      toast.success(t('mechanic.taskDetail.finding.toast.sentToAdvisor'))
      void refetchTask?.()
    } catch (error) {
      toast.error(
        getErrorMessage(error, t('mechanic.taskDetail.finding.toast.sendFailed')),
      )
    }
  }

  const submit = async () => {
    if (canSubmit) await send(notesValue.trim())
  }

  /** Sends a prepared text (AUT-3190: the defect lines), which first replaces the notes. */
  const reportText = async (text: string) => {
    if (!disabled && !uploading && !mutation.isPending) await send(text.trim(), text)
  }

  return {
    reportText,
    sentText: current?.text ?? null,
    submitFinding: submit,
    submitFindingPending: mutation.isPending,
    canSubmitFinding: canSubmit,
    sentFinding: current ? { sentAt: current.sentAt, status: current.status } : null,
    submitFindingError: mutation.error,
  }
}
