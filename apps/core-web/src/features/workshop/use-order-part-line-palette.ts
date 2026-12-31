import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
  useUndoIssueWorkshopPartLine,
} from '@/api/workshop-part-lines'
import type { WorkshopOrder } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import {
  createWorkshopPartLineIssueAction,
  createWorkshopPartLineReturnStagedAction,
  createWorkshopPartLineUndoIssueAction,
  createWorkshopPartRequestCancelAction,
} from '@/features/actions/workshop-part-request-actions'
import { runPartLineAction, runUndoIssue } from './run-part-line-action'
import { blockingPartLines, partBlockerAction, partBlockerLabel, type PartBlockerLine } from './part-blockers'
import { partReadyQuantity } from './part-ready-quantity'

type PaletteEntry = { lineItemId: string; taskId: string; label: string }
type StagedEntry = PaletteEntry & { line: PartBlockerLine }

function blockerEntries(
  order: Pick<WorkshopOrder, 'tasks'>,
  matches: (line: PartBlockerLine) => boolean,
): StagedEntry[] {
  return (order.tasks ?? []).flatMap((task) =>
    blockingPartLines(order, task.id)
      .filter(matches)
      .map((line) => ({
        lineItemId: line.id,
        taskId: task.id,
        label: partBlockerLabel(line),
        line,
      })),
  )
}

/** None on a finished order: there a lower quantity returns the parts (AUT-4827). */
function consumedEntries(order: Pick<WorkshopOrder, 'status' | 'tasks'>): StagedEntry[] {
  if (order.status === 'COMPLETED') return []
  return (order.tasks ?? []).flatMap((task) =>
    (task.lineItems ?? []).flatMap((item) => {
      if (item.type !== 'PART' || !item.id || (item.consumedQty ?? 0) <= 0) return []
      const line = { ...item, id: item.id, qty: item.qty ?? 0 }
      return [{ lineItemId: line.id, taskId: task.id, label: partBlockerLabel(line), line }]
    }),
  )
}

/** Cmd+K on the order page: "Entnehmen", "Zurück ins Lager", "Entnahme zurücknehmen" and "Anforderung stornieren" (AUT-2404, AUT-3125). */
export function useOrderPartLinePalette(order: Pick<WorkshopOrder, 'id' | 'status' | 'tasks'>, isLocked: boolean) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const allowed = canManageWorkshopTasks(access) && !isLocked
  const issueMutation = useIssueWorkshopPartLine()
  const undoMutation = useUndoIssueWorkshopPartLine()
  const [returnTarget, setReturnTarget] = useState<StagedEntry | null>(null)
  const [undoBinTarget, setUndoBinTarget] = useState<StagedEntry | null>(null)
  const cancelMutation = useCancelWorkshopPartRequest()
  const { mutateAsync: undoMutate } = undoMutation
  const { mutateAsync: issueMutate } = issueMutation
  const { mutateAsync: cancelMutate } = cancelMutation
  const issueEntries = useMemo(
    () => (allowed ? blockerEntries(order, (line) => partBlockerAction(line) === 'ISSUE' || partReadyQuantity(line) !== null) : []),
    [allowed, order],
  )
  // Also partly staged lines (still in picking); the dialog asks for quantity and bin.
  const returnEntries = useMemo(
    () => (allowed ? blockerEntries(order, (line) => (line.stagedQty ?? 0) > 0) : []),
    [allowed, order],
  )
  const undoEntries = useMemo(() => (allowed ? consumedEntries(order) : []), [allowed, order])
  const cancelEntries = useMemo(
    () => (allowed ? blockerEntries(order, (line) => partBlockerAction(line) === 'CANCEL_REQUEST') : []),
    [allowed, order],
  )
  const orderId = order.id

  useEffect(() => {
    const actions = [
      createWorkshopPartLineIssueAction({
        label: t('partBlockers.issue'),
        entries: issueEntries,
      }),
      createWorkshopPartLineReturnStagedAction({
        label: t('partBlockers.returnToStock'),
        entries: returnEntries,
      }),
      createWorkshopPartLineUndoIssueAction({
        label: t('partBlockers.undoIssue'),
        entries: undoEntries,
      }),
      createWorkshopPartRequestCancelAction({
        label: t('partBlockers.cancel'),
        entries: cancelEntries,
      }),
    ]
    const items = mapRegistryActionsToPalette(
      actions,
      access,
      {},
      {
        open: () => {},
        issue: (lineItemId: string) => {
          const entry = issueEntries.find((candidate) => candidate.lineItemId === lineItemId)
          if (!entry) return
          void runPartLineAction(
            () => issueMutate({ orderId, taskId: entry.taskId, lineItemId }),
            t('partBlockers.issued'),
            t('partBlockers.issueFailed'),
            {
              label: t('partBlockers.undo'),
              run: () => undoMutate({ orderId, taskId: entry.taskId, lineItemId }),
              done: t('partBlockers.undone'),
              failed: t('partBlockers.undoFailed'),
            },
          )
        },
        returnStaged: (lineItemId: string) =>
          setReturnTarget(returnEntries.find((candidate) => candidate.lineItemId === lineItemId) ?? null),
        undoIssue: (lineItemId: string) => {
          const entry = undoEntries.find((candidate) => candidate.lineItemId === lineItemId)
          if (!entry) return
          void runUndoIssue(
            () => undoMutate({ orderId, taskId: entry.taskId, lineItemId }),
            { done: t('partBlockers.undone'), failed: t('partBlockers.undoFailed') },
            () => setUndoBinTarget(entry),
          )
        },
        cancel: (lineItemId: string) =>
          void runPartLineAction(
            () => cancelMutate({ lineItemId }),
            t('partBlockers.cancelled'),
            t('partBlockers.cancelFailed'),
          ),
      },
      () => '',
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('partBlockers.paletteHeading'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [access, cancelEntries, cancelMutate, issueEntries, issueMutate, orderId, returnEntries, t, undoEntries, undoMutate])

  return {
    returnTarget,
    closeReturn: () => setReturnTarget(null),
    undoBinTarget,
    closeUndoBin: () => setUndoBinTarget(null),
  }
}
