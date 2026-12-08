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
  flushAndSaveNotes: () => Promise<void>
}

type SentFinding = { text: string; sentAt: string; status: string }

export function useSubmitMechanicFinding({
  taskId,
  disabled,
  hasNotes,
  notesValue = '',
  flushAndSaveNotes,
}: UseSubmitMechanicFindingOptions) {
  const { t } = useTranslation('workshop')
  const mutation = useSubmitMechanicFindingMutation()
  const commandIdRef = useRef<string | null>(null)

  const [sent, setSent] = useState<SentFinding | null>(null)

  const unchangedSinceSent = sent !== null && sent.text === notesValue.trim()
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
    sentFinding: sent
      ? { sentAt: sent.sentAt, status: sent.status, isAddition: true }
      : null,
    submitFindingError: mutation.error,
  }
}
