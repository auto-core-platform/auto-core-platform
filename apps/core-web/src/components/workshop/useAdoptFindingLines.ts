import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useReplaceWorkshopTaskLineItems } from '@/api/workshop'
import type { WorkshopTask } from '@/api/types'
import {
  createMechanicFindingAdoptAction,
  type MechanicFindingAdoptContext,
} from '@/features/actions/mechanic-finding-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { buildAdoptPayload, findingLinesAdopted, missingFindingLines, type FindingLine } from '@/lib/mechanic-finding-lines'

export type AdoptableFinding = { proposalId: string; taskId: string; lines: FindingLine[] }

/** Adopts proposed finding lines into their task (one save per task); also publishes the Cmd+K entry for all open findings. */
export function useAdoptFindingLines(orderId: string, tasks: WorkshopTask[] | undefined, findings: AdoptableFinding[]) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const replace = useReplaceWorkshopTaskLineItems()
  const action = useMemo(() => createMechanicFindingAdoptAction(t('mechanicFinding.lines.adoptAction')), [t])
  const isOpen = useCallback(
    (finding: AdoptableFinding) =>
      !findingLinesAdopted(
        tasks?.find((task) => task.id === finding.taskId),
        finding.lines,
      ),
    [tasks],
  )
  const openIds = useMemo(() => findings.filter(isOpen).map((finding) => finding.proposalId), [findings, isOpen])

  const adopt = useCallback(
    async (proposalId: string | null) => {
      const wanted = findings.filter((finding) => isOpen(finding) && (proposalId === null || finding.proposalId === proposalId))
      let latest = tasks
      for (const finding of wanted) {
        const task = latest?.find((entry) => entry.id === finding.taskId)
        if (!task) continue
        try {
          const updated = await replace.mutateAsync({
            orderId,
            taskId: task.id,
            expectedLineItemsVersion: task.lineItemsVersion,
            items: buildAdoptPayload(task, missingFindingLines(task, finding.lines)),
          })
          latest = updated.tasks ?? latest
          toast.success(t('mechanicFinding.lines.adopted', { count: finding.lines.length }))
        } catch (error: unknown) {
          toast.error(getErrorMessage(error, t('mechanicFinding.lines.adoptFailed')))
          return
        }
      }
    },
    [findings, isOpen, tasks, replace, orderId, t],
  )

  const runContext = useMemo<MechanicFindingAdoptContext>(() => ({ adopt }), [adopt])
  const hasOpen = openIds.length > 0

  const definitions = useMemo(() => (hasOpen ? [action] : []), [action, hasOpen])
  const record = useMemo(() => ({ proposalId: null, adoptable: true }), [])
  usePublishPageActions(definitions, record, runContext, access)

  return { action, runContext, isOpen, isPending: replace.isPending }
}
