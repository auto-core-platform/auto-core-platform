import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRejectAgentProposal } from '@/api/agent-proposals'
import { useCreateStaffTask } from '@/api/staff-tasks'
import type { WorkshopTask } from '@/api/types'
import { useApproveFindingByPhone, useFindingPhonePreview } from '@/api/workshop-finding-phone'
import { workshopOrderDetailQueryOptions } from '@/api/workshop/orders'
import type { WorkshopMechanicFinding } from '@/components/workshop/MechanicFindingAdvisorPanel'
import {
  clipText,
  phoneAnswerBlocker,
  phoneAnswerLines,
  phoneApprovalBody,
  type PhoneAnswerValues,
} from '@/features/workshop/finding-phone-answer'
import { formatGrossAmountInput } from '@/features/workshop/workshop-estimate-decision'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorBody, getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format/display'
import { ensureNamespaceLoaded } from '@/lib/i18n'

type Params = {
  orderId: string
  finding: WorkshopMechanicFinding
  task: WorkshopTask | undefined
  onDone: () => void
}

const INITIAL = {
  answer: '',
  decidedAt: '',
  channel: 'PHONE',
  note: '',
  resumeTask: true,
} as const

/** State and the three ways to save: yes freezes and approves, no rejects the finding, not reached adds a callback. */
export function usePhoneAnswer({ orderId, finding, task, onDone }: Params) {
  const { t } = useTranslation('workshop')
  const target = { orderId, proposalId: finding.proposal_id }
  const queryClient = useQueryClient()
  // The lines are fixed while the dialog shows them: what the advisor was shown is what gets saved.
  const [lines, setLines] = useState(() => phoneAnswerLines(task, finding.proposed_line_items))
  const preview = useFindingPhonePreview(target, lines)
  const approve = useApproveFindingByPhone(target)
  const rejection = useRejectAgentProposal()
  const callback = useCreateStaffTask()
  const [edits, setEdits] = useState<Partial<PhoneAnswerValues>>({})
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void ensureNamespaceLoaded('agent')
    void ensureNamespaceLoaded('tasks')
  }, [])

  const values: PhoneAnswerValues = {
    ...INITIAL,
    name: preview.data?.approver_name ?? '',
    amount: formatGrossAmountInput(preview.data?.new_total_gross),
    approvalNumber: preview.data?.approval_number ?? '',
    ...edits,
  }
  const set = (change: Partial<PhoneAnswerValues>) => {
    setError(null)
    setEdits((current) => ({ ...current, ...change }))
  }
  const blocker = phoneAnswerBlocker(values, preview.data)
  const busy = approve.isPending || rejection.isPending || callback.isPending

  const saveYes = async () => {
    if (!preview.data) return
    await approve.mutateAsync(phoneApprovalBody(values, lines, preview.data.new_total_gross))
    toast.success(t('phoneAnswer.saved'))
  }
  const saveNo = async () => {
    const at = formatDateTime(values.decidedAt ? new Date(values.decidedAt).toISOString() : new Date().toISOString())
    const reason = t('phoneAnswer.declinedReason', { name: values.name.trim(), at })
    await rejection.mutateAsync({ id: finding.proposal_id, reason: clipText([reason, values.note.trim()].filter(Boolean).join(' ')) })
    toast.success(t('phoneAnswer.declined'))
  }
  const saveCallback = async () => {
    const name = values.name.trim() || preview.data?.approver_name || ''
    await callback.mutateAsync({
      kind: 'CALLBACK',
      text: clipText(t('phoneAnswer.callbackText', { name, finding: finding.finding_text })),
      due_on: todayInputValue(),
      workshop_order_id: orderId,
    })
    toast.success(t('phoneAnswer.callbackSaved'))
  }

  /** The task's lines changed meanwhile: rebuild them from the stored order, which reads the amounts anew. */
  const reloadLines = async () => {
    const order = await queryClient.fetchQuery({ ...workshopOrderDetailQueryOptions(orderId), staleTime: 0 })
    const next = phoneAnswerLines(
      order.tasks?.find((entry) => entry.id === finding.workshop_task_id),
      finding.proposed_line_items,
    )
    setLines(next)
    if (next.line_items_version === lines.line_items_version) await preview.refetch()
  }

  const submit = async () => {
    if (blocker !== null || busy) return
    setError(null)
    try {
      if (values.answer === 'YES') await saveYes()
      else if (values.answer === 'NO') await saveNo()
      else await saveCallback()
      onDone()
    } catch (caught: unknown) {
      await recover(caught)
    }
  }

  /** A refusal saved nothing. A changed amount or changed lines are read again, so the new amount shows. */
  const recover = async (caught: unknown) => {
    const code = getErrorCode(caught)
    const linesChanged = code === 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT'
    if (!linesChanged && code !== 'ESTIMATE_TOTAL_CHANGED') {
      setError(getErrorMessage(caught, t('phoneAnswer.failed')))
      return
    }
    setEdits(({ amount: _stale, ...current }) => current)
    if (linesChanged) {
      setError(t('phoneAnswer.linesChanged'))
      await reloadLines().catch((failure: unknown) => setError(getErrorMessage(failure, t('phoneAnswer.failed'))))
      return
    }
    const total = String(getErrorBody(caught)?.current_total_gross ?? '')
    setError(t('phoneAnswer.totalChanged', { total: formatGrossAmountInput(total) }))
    await preview.refetch()
  }

  const previewError = preview.isError ? getErrorMessage(preview.error, t('phoneAnswer.failed')) : null
  return { values, set, preview, previewError, blocker, busy, error, submit }
}
