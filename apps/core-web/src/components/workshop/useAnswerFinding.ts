import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useRejectAgentProposal, useApproveAgentProposal } from '@/api/agent-proposals'
import type { WorkshopTask } from '@/api/types'
import { useReplaceWorkshopTaskLineItems, workshopKeys } from '@/api/workshop'
import { orderFindingsQuery, type WorkshopMechanicFinding } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { newEstimateOrderPath } from '@/features/workshop/new-estimate-prefill'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { buildAdoptPayload, missingFindingLines, parseFindingLines } from '@/lib/mechanic-finding-lines'

/**
 * The advisor's answer to an open finding. Accepting approves the proposal first and then adds the proposed lines that
 * are not on the task yet: the approval refuses a task whose lines changed since the finding was sent. When only the
 * line save fails, the finding is in the context column, where its lines can still be adopted.
 * A finding without lines becomes a task of its own on the server; the page opens it for its lines (AUT-4825).
 */
export function useAnswerFinding(orderId: string, tasks: WorkshopTask[] | undefined, onAccepted: () => void) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const replace = useReplaceWorkshopTaskLineItems()
  const approve = useApproveAgentProposal()
  const rejection = useRejectAgentProposal()
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [accepting, setAccepting] = useState(false)

  // The decision requests take their fallback error texts from the agent namespace.
  useEffect(() => {
    void ensureNamespaceLoaded('agent')
  }, [])

  const openCreatedTask = useCallback(
    async (taskId: unknown, startPath: string) => {
      // The order must know the new task before the page can open it. The findings are already loading again: with their
      // answer the banner closes, which would move the page under the opened task.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId), exact: true }),
        queryClient.refetchQueries({ queryKey: orderFindingsQuery(orderId).queryKey }, { cancelRefetch: false }),
      ])
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      if (typeof taskId !== 'string') {
        // Accepted before, for example by phone: no new task to open.
        toast.info(t('openFindings.banner.alreadyAccepted'))
        return
      }
      toast.success(t('openFindings.banner.taskCreated'))
      // The advisor may have left the order while it was loading: never pull them back. The address says so, not this
      // component: it is mounted anew when the last open finding is gone.
      if (window.location.pathname === startPath) navigate(newEstimateOrderPath(orderId, taskId))
    },
    [queryClient, orderId, navigate, t],
  )

  const runAccept = useCallback(
    async (finding: WorkshopMechanicFinding) => {
      const startPath = window.location.pathname
      const lines = parseFindingLines(finding.proposed_line_items)
      const task = tasks?.find((entry) => entry.id === finding.workshop_task_id)
      const missing = task ? missingFindingLines(task, lines) : []
      let createdTaskId: unknown
      try {
        const proposal = await approve.mutateAsync(finding.proposal_id)
        createdTaskId = proposal.preview_json?.created_task_id
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('openFindings.banner.acceptFailed')))
        return
      }
      if (lines.length === 0) {
        await openCreatedTask(createdTaskId, startPath)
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
    [tasks, replace, approve, orderId, onAccepted, openCreatedTask, t],
  )

  // Pending until the page has the answer: between two requests the finding is still listed as open.
  const accept = useCallback(
    async (finding: WorkshopMechanicFinding) => {
      setAccepting(true)
      try {
        await runAccept(finding)
      } finally {
        setAccepting(false)
      }
    },
    [runAccept],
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
    isPending: accepting || rejection.isPending,
  }
}
