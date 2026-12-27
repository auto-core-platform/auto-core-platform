import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRejectAgentProposal, useApproveAgentProposal } from '@/api/agent-proposals'
import type { WorkshopTask } from '@/api/types'
import { useReplaceWorkshopTaskLineItems } from '@/api/workshop'
import type { WorkshopMechanicFinding } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { buildAdoptPayload, missingFindingLines, parseFindingLines } from '@/lib/mechanic-finding-lines'

/**
 * The advisor's answer to an open finding. Accepting approves the proposal first and then adds the proposed lines that
 * are not on the task yet: the approval refuses a task whose lines changed since the finding was sent. When only the
 * line save fails, the finding is in the context column, where its lines can still be adopted.
 */
export function useAnswerFinding(orderId: string, tasks: WorkshopTask[] | undefined, onAccepted: () => void) {
  const { t } = useTranslation('workshop')
  const replace = useReplaceWorkshopTaskLineItems()
  const approve = useApproveAgentProposal()
  const rejection = useRejectAgentProposal()
  const [rejectingId, setRejectingId] = useState<string | null>(null)

  // The decision requests take their fallback error texts from the agent namespace.
  useEffect(() => {
    void ensureNamespaceLoaded('agent')
  }, [])

  const accept = useCallback(
    async (finding: WorkshopMechanicFinding) => {
      const task = tasks?.find((entry) => entry.id === finding.workshop_task_id)
      const missing = task ? missingFindingLines(task, parseFindingLines(finding.proposed_line_items)) : []
      try {
        await approve.mutateAsync(finding.proposal_id)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('openFindings.banner.acceptFailed')))
        return
      }
      if (task && missing.length > 0) {
        try {
          await replace.mutateAsync({
            orderId,
            taskId: task.id,
            expectedLineItemsVersion: task.lineItemsVersion,
            items: buildAdoptPayload(task, missing),
          })
        } catch {
          toast.error(t('openFindings.banner.linesFailed'))
          return
        }
      }
      toast.success(t('openFindings.banner.accepted'))
      onAccepted()
    },
    [tasks, replace, approve, orderId, onAccepted, t],
  )

  const reject = useCallback(
    async (reason: string) => {
      if (!rejectingId) return
      try {
        await rejection.mutateAsync({ id: rejectingId, reason: reason.trim() || undefined })
        toast.success(t('openFindings.banner.rejected'))
        setRejectingId(null)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('openFindings.banner.rejectFailed')))
      }
    },
    [rejectingId, rejection, t],
  )

  return {
    accept,
    reject,
    rejectingId,
    setRejectingId,
    isPending: replace.isPending || approve.isPending || rejection.isPending,
  }
}
