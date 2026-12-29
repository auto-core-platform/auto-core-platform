import { useCallback } from 'react'
import { toast } from 'sonner'
import { useCopyWorkshopTaskLine, useReorderWorkshopTaskLines } from '@/api/workshop/sorting'
import { movedIds, type MoveDirection } from '@/features/workshop/move-item'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { TaskLineItem } from './TaskLineItemEditor'

/** What a line row offers to copy it or to move it within its task. */
export interface LineArrangement {
  canCopy: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  copy: () => void
  move: (direction: MoveDirection) => void
}

/** A line the server has not stored yet has a client id. */
const isUnsaved = (line: TaskLineItem) => line.id.startsWith('li-') || line.id.startsWith('tmp-')

export async function attemptArrangement(run: () => Promise<unknown>) {
  try {
    await run()
  } catch (error) {
    toast.error(getErrorMessage(error, i18n.t('workshop:sort.failed')))
  }
}

/** AUT-4061: copy and move of the lines of one task; off while a line is still being stored. */
export function useLineArrangement(orderId: string, taskId: string, lines: TaskLineItem[]) {
  const copyLine = useCopyWorkshopTaskLine()
  const reorder = useReorderWorkshopTaskLines()
  const blocked = copyLine.isPending || reorder.isPending || lines.some(isUnsaved)
  const ids = lines.map((line) => line.id)

  return (line: TaskLineItem): LineArrangement => ({
    // Core and deposit lines come with their part.
    canCopy: !blocked && !line.linkedLineId,
    canMoveUp: !blocked && movedIds(ids, line.id, 'up') !== null,
    canMoveDown: !blocked && movedIds(ids, line.id, 'down') !== null,
    copy: () => void attemptArrangement(() => copyLine.mutateAsync({ orderId, taskId, lineId: line.id })),
    move: (direction) => {
      const lineIds = movedIds(ids, line.id, direction)
      if (lineIds) void attemptArrangement(() => reorder.mutateAsync({ orderId, taskId, lineIds }))
    },
  })
}

/** The same two steps for Cmd+K, which names task and line itself. */
export function useLineOrderSteps(orderId: string) {
  const copyLine = useCopyWorkshopTaskLine()
  const reorder = useReorderWorkshopTaskLines()
  const { mutateAsync: copy } = copyLine
  const { mutateAsync: move } = reorder
  return {
    pending: copyLine.isPending || reorder.isPending,
    copyLine: useCallback((taskId: string, lineId: string) => attemptArrangement(() => copy({ orderId, taskId, lineId })), [copy, orderId]),
    moveLine: useCallback((taskId: string, lineIds: string[]) => attemptArrangement(() => move({ orderId, taskId, lineIds })), [move, orderId]),
  }
}
