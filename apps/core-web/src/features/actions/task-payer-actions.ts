import { HandCoins } from 'lucide-react'

import type { WarrantyPayerOptions, WorkshopTask } from '@/api/types'
import { canManageWorkshopTasks } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { hasThirdPartyWork } from './third-party-work'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type TaskPayerRunContext = {
  /** null = back to the proposal. */
  updatePayer: (taskId: string, payerCustomerId: string | null) => void | Promise<void>
}

export type TaskPayerLabels = {
  action: string
  reset: string
}

type PayerTask = Pick<WorkshopTask, 'id' | 'title' | 'cost_bearer' | 'lineItems'>

/**
 * AUT-4587: "change the payer" of a warranty or goodwill task in Cmd+K: pick the task, then a marked
 * payer or the proposal. It runs the same mutation as the picker on the task.
 */
export function createTaskPayerAction(
  tasks: ReadonlyArray<PayerTask>,
  readOnly: boolean,
  options: Pick<WarrantyPayerOptions, 'possible_payers' | 'task_payers'> | undefined,
  labels: TaskPayerLabels,
): EntityActionDefinition<{ id: string }, TaskPayerRunContext> {
  const baseId = ENTITY_ACTION_IDS.workOrderTaskPayer
  const paid = tasks.filter(hasThirdPartyWork)

  const childrenOf = (task: PayerTask, taskId: string) => {
    const chosen = options?.task_payers.find((entry) => entry.task_id === task.id)
    const payers = (options?.possible_payers ?? []).map((payer) => ({
      id: `${taskId}.${sanitizeActionIdSegment(payer.id)}`,
      label: payer.name,
      icon: HandCoins,
      isEnabled: () => payer.id !== chosen?.payer_customer_id,
      run: async (_record: { id: string }, context: TaskPayerRunContext) => {
        await context.updatePayer(task.id, payer.id)
      },
    }))
    const reset = {
      id: `${taskId}.reset`,
      label: labels.reset,
      icon: HandCoins,
      isEnabled: () => chosen !== undefined,
      run: async (_record: { id: string }, context: TaskPayerRunContext) => {
        await context.updatePayer(task.id, null)
      },
    }
    return [...payers, reset]
  }

  return {
    id: baseId,
    kind: 'run',
    label: labels.action,
    icon: HandCoins,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => !readOnly && paid.length > 0 && options !== undefined,
    children: paid.map((task) => {
      const taskId = `${baseId}.${sanitizeActionIdSegment(task.id)}`
      return { id: taskId, label: task.title, icon: HandCoins, children: childrenOf(task, taskId) }
    }),
    run: () => {},
  }
}
