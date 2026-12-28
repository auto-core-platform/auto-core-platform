import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { boardKeys, type BoardOrder, workshopOrderDetailQueryOptions } from '@/api/workshop'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { canAcceptWorkshopOrder, canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { useChangeTaskStatus } from '@/features/actions/use-change-task-status'
import { completesOrder } from '@/features/workshop/finish-order-gate'
import type { BoardStepContextValue } from './board-step-context'
import {
  boardStepBlockOf,
  isStatusStepDrop,
  offeredBoardStep,
  statusDropBlockOf,
} from './workshop-board-next-step'

/** Checks off the last open task, after making sure the order still ends with it. */
function useFinishFromBoard() {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const changeTaskStatus = useChangeTaskStatus()
  const running = React.useRef(new Set<string>())

  return React.useCallback(
    async (orderId: string, taskId: string) => {
      if (running.current.has(orderId)) return
      running.current.add(orderId)
      try {
        const order = await workshopOrderDetailQueryOptions(orderId).queryFn().catch(() => null)
        if (!order) {
          toast.error(t('board.step.loadFailed'))
          return
        }
        const task = order.tasks?.find((candidate) => candidate.id === taskId)
        // The board can be stale: never just check off a task that would not finish the order.
        if (!task || task.status === 'DONE' || !completesOrder(order.tasks ?? [], taskId, 'DONE')) {
          toast.warning(t('board.step.changed'))
          await queryClient.invalidateQueries({ queryKey: boardKeys.active() })
          return
        }
        await changeTaskStatus(orderId, taskId, 'DONE', task.status)
      } finally {
        running.current.delete(orderId)
      }
    },
    [changeTaskStatus, queryClient, t],
  )
}

/**
 * The status steps of the board (AUT-3757): accept a planned order, finish an order. Menu and drag run the same
 * dialogs as the order page.
 */
export function useWorkshopBoardNextStep(viewMode: BoardViewMode, orders: BoardOrder[]) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const queryClient = useQueryClient()
  const finish = useFinishFromBoard()
  const [accepting, setAccepting] = React.useState<BoardOrder | null>(null)
  const canAccept = canAcceptWorkshopOrder(access)
  const canFinish = canManageWorkshopTasks(access)

  const step = React.useMemo<BoardStepContextValue>(() => {
    const stepAccess = { canAccept, canFinish }
    const offered = (order: BoardOrder) => offeredBoardStep(order, stepAccess)
    return {
      offered,
      draggable: (order) => viewMode === 'status' && offered(order) !== null,
      run: (order) => {
        const next = offered(order)
        if (!next || boardStepBlockOf(next)) return
        if (next.kind === 'ACCEPT') setAccepting(order)
        else if (next.taskId) void finish(order.id, next.taskId)
      },
    }
  }, [canAccept, canFinish, finish, viewMode])

  /** Text under a status column the dragged card may not go to. */
  const dropBlockText = (order: BoardOrder | null, columnId: string): string | undefined => {
    if (viewMode !== 'status' || !order) return undefined
    const block = statusDropBlockOf(order, columnId, { canAccept, canFinish })
    return block ? t(`board.step.blocked.${block}`, { count: order.nextStep?.openTaskCount ?? 0 }) : undefined
  }

  const onStatusDrop = React.useCallback(
    (orderId: string, columnId: string) => {
      const order = orders.find((candidate) => candidate.id === orderId)
      if (order && isStatusStepDrop(order, columnId, { canAccept, canFinish })) step.run(order)
    },
    [canAccept, canFinish, orders, step],
  )

  const closeAccept = React.useCallback(() => {
    setAccepting(null)
    void queryClient.invalidateQueries({ queryKey: boardKeys.active() })
  }, [queryClient])

  return { step, dropBlockText, onStatusDrop, accepting, closeAccept }
}
