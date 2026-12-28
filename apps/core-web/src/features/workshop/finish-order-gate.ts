import { createElement, Fragment } from 'react'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { FinishOrderDialog, type FinishOrderDecision } from './FinishOrderDialog'
import { blockingPartLines } from './part-blockers'
import { isLineEntryPageOpen, settleLineEntries } from './settle-line-entries'
import type { SafetyDefectAnswer } from './safety-defect/safety-answer'
import { TaskPartsBlockedDialog } from './TaskPartsBlockedDialog'

/** Setting this task to DONE leaves no other task open, which completes the order. */
export function completesOrder(tasks: WorkshopTask[], taskId: string, status: WorkshopTaskStatus): boolean {
  return status === 'DONE' && tasks.every((task) => task.id === taskId || task.status === 'DONE')
}

function showInShell(element: ReturnType<typeof createElement>): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element })
}

/** Announces the finish of the order in the app shell (AUT-2026). Resolves with the choice, or null when cancelled. */
export function askFinishOrder(order: WorkshopOrder, taskId: string, openTaskIds?: string[]): Promise<FinishOrderDecision | null> {
  return new Promise((resolve) => {
    showInShell(
      createElement(FinishOrderDialog, {
        order,
        taskId,
        openTaskIds,
        onDecision: (decision) => {
          showInShell(createElement(Fragment))
          resolve(decision)
        },
      }),
    )
  })
}

/** True when the task has parts the server would refuse to complete (picked, not issued, or an open request). */
export function hasBlockingParts(order: Pick<WorkshopOrder, 'tasks'>, taskId: string): boolean {
  return blockingPartLines(order, taskId).length > 0
}

/** Checking this task off is refused for its parts and the finish dialog (last task) does not take over. */
export function needsPartsBlockedDialog(tasks: WorkshopTask[], taskId: string, status: WorkshopTaskStatus): boolean {
  return status === 'DONE' && !completesOrder(tasks, taskId, status) && hasBlockingParts({ tasks }, taskId)
}

/** Names the blocking parts of a task in the app shell (AUT-2404). Resolves when the advisor closes it. */
export function askTaskPartsBlocked(order: WorkshopOrder, taskId: string): Promise<void> {
  return new Promise((resolve) => {
    showInShell(
      createElement(TaskPartsBlockedDialog, {
        order,
        taskId,
        onClose: () => {
          showInShell(createElement(Fragment))
          resolve()
        },
      }),
    )
  })
}

const loadOrder = (orderId: string) => workshopOrderDetailQueryOptions(orderId).queryFn().catch(() => null)

/** The order as it is once the page that shows it has saved everything; null when something is still open there. */
async function settledOrder(order: WorkshopOrder): Promise<WorkshopOrder | null> {
  if (!isLineEntryPageOpen(order.id)) return order
  if (!(await settleLineEntries(order.id))) return null
  return (await loadOrder(order.id)) ?? order
}

/**
 * Entry point of the command palette and the row menu, which only know ids: loads the order, asks when this status
 * change completes it. Resolves with the options to send, or null when the advisor cancelled.
 */
export async function confirmFinishForTaskStatus(
  input: { orderId: string; taskId: string; status: WorkshopTaskStatus },
): Promise<{ notifyCustomer?: true; estimateOverrideReason?: string; safetyDefectAnswer?: SafetyDefectAnswer } | null> {
  if (input.status !== 'DONE') return {}
  const order = await loadOrder(input.orderId)
  if (!order) return {}
  if (!completesOrder(order.tasks ?? [], input.taskId, input.status)) {
    if (!hasBlockingParts(order, input.taskId)) return {}
    await askTaskPartsBlocked(order, input.taskId)
    return null
  }
  const settled = await settledOrder(order)
  const decision = settled && (await askFinishOrder(settled, input.taskId))
  if (!decision) return null
  return {
    ...(decision.notifyCustomer ? { notifyCustomer: true as const } : {}),
    ...(decision.estimateOverrideReason ? { estimateOverrideReason: decision.estimateOverrideReason } : {}),
    ...(decision.safetyDefectAnswer ? { safetyDefectAnswer: decision.safetyDefectAnswer } : {}),
  }
}
