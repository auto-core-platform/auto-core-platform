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

export type SentFinding = {
  text: string
  sentAt: string
  status: string
  reason?: string | null
  customerApproved?: boolean
}

export type FindingBlockedReason =
  | 'done'
  | 'uploading'
  | 'noText'
  | 'textForPhotos'
  | 'unchanged'
  | 'additionForPhotos'

/** Why the send button is off; the server needs new text with every finding, also for new photos (AUT-3208). */
function findingBlockedReason(state: {
  disabled: boolean
  uploading: boolean
  hasNotes: boolean
  unchanged: boolean
  hasPhotos: boolean
}): FindingBlockedReason | null {
  if (state.disabled) return 'done'
  if (state.uploading) return 'uploading'
  if (!state.hasNotes) return state.hasPhotos ? 'textForPhotos' : 'noText'
  if (state.unchanged) return state.hasPhotos ? 'additionForPhotos' : 'unchanged'
  return null
}

/** The newer of the just-sent finding and the one the server reports. */
function pickCurrentFinding(
  local: SentFinding | null,
  server: SentFinding | null,
): SentFinding | null {
  if (!local) return server
  if (!server) return local
  return local.sentAt > server.sentAt ? local : server
}

function toSentFinding(text: string, response?: { createdAt?: string; status?: string }): SentFinding {
  return {
    text,
    sentAt: response?.createdAt ?? new Date().toISOString(),
    status: response?.status ?? 'PENDING',
  }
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
  const [safetyDefect, setSafetyDefect] = useState(false)

  const current = pickCurrentFinding(sent, serverFinding)
  const unchangedSinceSent =
    current !== null && current.text === notesValue.trim()
  // Marking an already sent finding as a safety defect can be sent again (AUT-3197).
  const blockedReason = findingBlockedReason({
    disabled,
    uploading,
    hasNotes,
    unchanged: unchangedSinceSent && !safetyDefect,
    hasPhotos: attachedIds.length > 0,
  })
  const canSubmit = blockedReason === null && !mutation.isPending

  const saveNotes = async (replacement?: string): Promise<boolean> => {
    try {
      await flushAndSaveNotes(replacement)
      return true
    } catch (error) {
      toast.error(
        getErrorMessage(error, t('mechanic.taskDetail.finding.toast.notesSaveFailed')),
      )
      return false
    }
  }

  const send = async (text: string, replacement?: string): Promise<boolean> => {
    const sentIds = attachedIds
    if (!(await saveNotes(replacement))) return false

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
          ...(safetyDefect ? { safety_defect: true } : {}),
        },
      })
      commandIdRef.current = null
      setSent(toSentFinding(text, response))
      setSafetyDefect(false)
      onSent?.(sentIds)
      toast.success(t('mechanic.taskDetail.finding.toast.sentToAdvisor'))
      void refetchTask?.()
      return true
    } catch (error) {
      toast.error(
        getErrorMessage(error, t('mechanic.taskDetail.finding.toast.sendFailed')),
      )
      return false
    }
  }

  const submit = async () => {
    if (canSubmit) await send(notesValue.trim())
  }

  /** Sends a prepared text (AUT-3190: the defect lines), which first replaces the notes. True once it is sent. */
  const reportText = async (text: string): Promise<boolean> => {
    if (disabled || uploading || mutation.isPending) return false
    return send(text.trim(), text)
  }

  return {
    reportText,
    sentText: current?.text ?? null,
    submitFinding: submit,
    submitFindingPending: mutation.isPending,
    canSubmitFinding: canSubmit,
    blockedReason: mutation.isPending ? null : blockedReason,
    sentFinding: current
      ? {
          sentAt: current.sentAt,
          status: current.status,
          reason: current.reason,
          customerApproved: current.customerApproved,
        }
      : null,
    submitFindingError: mutation.error,
    // None on a finished task: it has no safety mark to set (AUT-3197).
    safety: disabled
      ? undefined
      : {
          marked: safetyDefect,
          onChange: (value: boolean) => {
            // Another payload needs another command id: a retry with the old one is refused.
            commandIdRef.current = null
            setSafetyDefect(value)
          },
        },
  }
}
