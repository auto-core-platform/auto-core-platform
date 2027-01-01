import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { CatalogPartSearchItem, WorkshopTask } from '@/api/types'
import { registerLineEntryPage } from '@/features/workshop/settle-line-entries'
import { formatNumber } from '@/lib/format'
import { generateId } from '@/lib/id'
import type { LaborResolveContext } from './labor-resolution'
import { LineEntriesContext, needsUser, type EntryRow, type LineAmounts, type LineEntries } from './line-entries-context'
import { draftToLine, partDraft, priceDraft, type TaskLineDraft } from './task-line-draft'
import { mergeLineItem } from './task-line-item-edits'
import type { TaskLineItem } from './TaskLineItemEditor'
import { usePartScans } from './usePartScans'

interface LineEntriesProviderProps {
  workshopOrderId: string
  laborContext?: LaborResolveContext
  tasks: Pick<WorkshopTask, 'id' | 'cost_bearer'>[]
  /** The task takes no lines: the order is closed or an issued invoice bills the task. */
  isLocked: (taskId: string) => boolean
  /** Changes the lines the task has at this moment and saves them; false when they could not be saved. */
  updateLines: (taskId: string, update: (lines: TaskLineItem[]) => TaskLineItem[]) => Promise<boolean>
  /** Opens the task and leads to its first open scan. */
  showScans: (taskId: string) => void
  children: ReactNode
}

/**
 * New lines of all tasks of the order page: what is scanned, and what is added. It outlives the entry row of a task,
 * which is only there while the task is open (AUT-4056).
 */
export function LineEntriesProvider({ children, ...page }: LineEntriesProviderProps) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const { workshopOrderId, tasks } = page
  const latest = useRef(page)
  useLayoutEffect(() => {
    latest.current = page
  })
  const rows = useRef(new Map<string, EntryRow>())

  const taskOf = (taskId: string) => latest.current.tasks.find((task) => task.id === taskId)

  const pricePart = (taskId: string, part: CatalogPartSearchItem) =>
    priceDraft(partDraft(part), latest.current.laborContext, taskOf(taskId)?.cost_bearer)

  /** Adds a line to the task, or its quantity to the line that already has the same item. */
  function addLine(taskId: string, draft: TaskLineDraft, amounts: LineAmounts): Promise<boolean> | null {
    const task = taskOf(taskId)
    if (!task || latest.current.isLocked(taskId)) return null
    // AUT-4068: the key stays with the line, so a later save updates it instead of adding it again.
    const next = draftToLine(`li-${generateId()}`, draft, amounts)
    let merged: { id: string | null; qty?: number } = { id: null }
    const saved = latest.current.updateLines(taskId, (lines) => {
      const { items, mergedId, mergedQty } = mergeLineItem(lines, next, task.cost_bearer)
      merged = { id: mergedId, qty: mergedQty }
      return items
    })
    if (merged.id) toast.success(t('taskLineEditor.mergedQty', { qty: formatNumber(merged.qty) }))
    rows.current.get(taskId)?.added(draft.label, merged.id)
    return saved
  }

  const queue = usePartScans({
    workshopOrderId,
    pricePart,
    addLine,
    takeBack: (taskId, text) => rows.current.get(taskId)?.takeBack(text) ?? false,
  })
  const { scans, list, change } = queue

  const attach = useCallback(
    (taskId: string, row: EntryRow) => {
      rows.current.set(taskId, row)
      return () => {
        rows.current.delete(taskId)
        // What stood in the field is still to be assigned.
        if (list.current.some((scan) => scan.taskId === taskId && scan.inField)) {
          change(list.current.map((scan) => (scan.taskId === taskId ? { ...scan, inField: false } : scan)))
        }
      }
    },
    [list, change],
  )

  useEffect(() => {
    const isGone = ({ taskId }: { taskId: string }) => !tasks.some((task) => task.id === taskId)
    const lost = list.current.filter(isGone)
    if (lost.length === 0) return
    change(list.current.filter((scan) => !isGone(scan)))
    toast.error(t('taskLineEditor.scan.taskGone', { text: lost.map((scan) => scan.text).join(', ') }))
  }, [tasks, scans, list, change, t])

  useEffect(() => {
    const showOpen = (includeSearching: boolean) => {
      if ([...rows.current.values()].some((row) => row.focusPicked())) {
        toast.error(t('orderPage.finish.picked'))
        return true
      }
      const scan = list.current.find((candidate) => includeSearching || needsUser(candidate))
      if (!scan) return false
      toast.error(t('orderPage.finish.openScan', { text: scan.text }))
      latest.current.showScans(scan.taskId)
      return true
    }
    return registerLineEntryPage(workshopOrderId, {
      queryClient,
      hasScans: () => list.current.length > 0,
      isSearching: () => list.current.some((scan) => !needsUser(scan)),
      showOpen,
    })
  }, [workshopOrderId, queryClient, list, t])

  const actions = useRef({ ...queue, addLine })
  useLayoutEffect(() => {
    actions.current = { ...queue, addLine }
  })
  const entries = useMemo<LineEntries>(
    () => ({
      scans,
      attach,
      enqueue: (taskId, text, known) => actions.current.enqueue(taskId, text, known),
      retry: (scan) => actions.current.retry(scan),
      setInField: (id, inField) => actions.current.setInField(id, inField),
      drop: (id) => actions.current.drop(id),
      addLine: (taskId, draft, amounts) => actions.current.addLine(taskId, draft, amounts),
    }),
    [scans, attach],
  )

  return <LineEntriesContext.Provider value={entries}>{children}</LineEntriesContext.Provider>
}
