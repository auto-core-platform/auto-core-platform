import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useReplaceWorkshopTaskLineItems } from '@/api/workshop'
import type { WorkshopTask } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import {
  createMechanicFindingAdoptAction,
  type MechanicFindingAdoptContext,
} from '@/features/actions/mechanic-finding-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { getErrorMessage } from '@/lib/error-utils'
import { buildAdoptPayload, findingLinesAdopted, type FindingLine } from '@/lib/mechanic-finding-lines'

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
      for (const finding of wanted) {
        const task = tasks?.find((entry) => entry.id === finding.taskId)
        if (!task) continue
        try {
          await replace.mutateAsync({
            orderId,
            taskId: task.id,
            expectedLineItemsVersion: task.lineItemsVersion,
            items: buildAdoptPayload(task, finding.lines),
          })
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

  useEffect(() => {
    const items = mapRegistryActionsToPalette(
      [action],
      access,
      { proposalId: null, adoptable: hasOpen },
      runContext,
      () => t('mechanicFinding.lines.paletteDescription'),
    ).filter((item) => !item.disabled)
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('mechanicFinding.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [action, access, hasOpen, runContext, t])

  return { action, runContext, isOpen, isPending: replace.isPending }
}
