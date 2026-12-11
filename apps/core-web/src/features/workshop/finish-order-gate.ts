import { createElement, Fragment } from 'react'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { FinishOrderDialog, type FinishOrderDecision } from './FinishOrderDialog'

/** Setting this task to DONE leaves no other task open, which completes the order. */
export function completesOrder(tasks: WorkshopTask[], taskId: string, status: WorkshopTaskStatus): boolean {
  return status === 'DONE' && tasks.every((task) => task.id === taskId || task.status === 'DONE')
}

function showInShell(element: ReturnType<typeof createElement>): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element })
}

/** Announces the finish of the order in the app shell (AUT-2026). Resolves with the choice, or null when cancelled. */
export function askFinishOrder(order: WorkshopOrder, taskId: string): Promise<FinishOrderDecision | null> {
  return new Promise((resolve) => {
    showInShell(
      createElement(FinishOrderDialog, {
        order,
        taskId,
        onDecision: (decision) => {
          showInShell(createElement(Fragment))
          resolve(decision)
        },
      }),
    )
  })
}

/**
 * Entry point of the command palette and the row menu, which only know ids: loads the order, asks when this status
 * change completes it. Resolves with the options to send, or null when the advisor cancelled.
 */
export async function confirmFinishForTaskStatus(
  input: { orderId: string; taskId: string; status: WorkshopTaskStatus },
): Promise<{ notifyCustomer?: false } | null> {
  if (input.status !== 'DONE') return {}
  const order = await workshopOrderDetailQueryOptions(input.orderId).queryFn().catch(() => null)
  if (!order || !completesOrder(order.tasks ?? [], input.taskId, input.status)) return {}
  const decision = await askFinishOrder(order, input.taskId)
  if (!decision) return null
  return decision.notifyCustomer ? {} : { notifyCustomer: false }
}
