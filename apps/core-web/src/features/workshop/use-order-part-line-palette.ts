import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
  useReturnStagedWorkshopPartLine,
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
import { runPartLineAction } from './run-part-line-action'
import { blockingPartLines, partBlockerAction, partBlockerLabel, type PartBlockerLine } from './part-blockers'

type PaletteEntry = { lineItemId: string; taskId: string; label: string; returnLocationId?: string | null }

function blockerEntries(
  order: Pick<WorkshopOrder, 'tasks'>,
  matches: (line: PartBlockerLine) => boolean,
): PaletteEntry[] {
  return (order.tasks ?? []).flatMap((task) =>
    blockingPartLines(order, task.id)
      .filter(matches)
      .map((line) => ({
        lineItemId: line.id,
        taskId: task.id,
        label: partBlockerLabel(line),
        returnLocationId: line.returnLocationId ?? null,
      })),
  )
}

function consumedEntries(order: Pick<WorkshopOrder, 'tasks'>): PaletteEntry[] {
  return (order.tasks ?? []).flatMap((task) =>
    (task.lineItems ?? []).flatMap((line) =>
      line.type === 'PART' && line.id && (line.consumedQty ?? 0) > 0
        ? [{ lineItemId: line.id, taskId: task.id, label: partBlockerLabel({ ...line, id: line.id, qty: line.qty ?? 0 }) }]
        : [],
    ),
  )
}

/** Cmd+K on the order page: "Entnehmen", "Zurück ins Lager", "Entnahme zurücknehmen" and "Anforderung stornieren" (AUT-2404, AUT-3125). */
export function useOrderPartLinePalette(order: Pick<WorkshopOrder, 'id' | 'tasks'>, isLocked: boolean) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const allowed = canManageWorkshopTasks(access) && !isLocked
  const issueMutation = useIssueWorkshopPartLine()
  const undoMutation = useUndoIssueWorkshopPartLine()
  const returnStagedMutation = useReturnStagedWorkshopPartLine()
  const cancelMutation = useCancelWorkshopPartRequest()
  const { mutateAsync: undoMutate } = undoMutation
  const { mutateAsync: issueMutate } = issueMutation
  const { mutateAsync: returnStagedMutate } = returnStagedMutation
  const { mutateAsync: cancelMutate } = cancelMutation
  const issueEntries = useMemo(
    () => (allowed ? blockerEntries(order, (line) => partBlockerAction(line) === 'ISSUE') : []),
    [allowed, order],
  )
  // Also partly staged lines (still in picking); without a usable bin the row button opens the dialog instead.
  const returnEntries = useMemo(
    () =>
      allowed
        ? blockerEntries(order, (line) => (line.stagedQty ?? 0) > 0 && Boolean(line.returnLocationId))
        : [],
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
        returnStaged: (lineItemId: string) => {
          const entry = returnEntries.find((candidate) => candidate.lineItemId === lineItemId)
          if (!entry?.returnLocationId) return
          void runPartLineAction(
            () =>
              returnStagedMutate({
                orderId,
                taskId: entry.taskId,
                lineItemId,
                returnLocationId: entry.returnLocationId as string,
              }),
            t('partBlockers.returned'),
            t('partBlockers.returnFailed'),
          )
        },
        undoIssue: (lineItemId: string) => {
          const entry = undoEntries.find((candidate) => candidate.lineItemId === lineItemId)
          if (!entry) return
          void runPartLineAction(
            () => undoMutate({ orderId, taskId: entry.taskId, lineItemId }),
            t('partBlockers.undone'),
            t('partBlockers.undoFailed'),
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
  }, [access, cancelEntries, cancelMutate, issueEntries, issueMutate, orderId, returnEntries, returnStagedMutate, t, undoEntries, undoMutate])
}
