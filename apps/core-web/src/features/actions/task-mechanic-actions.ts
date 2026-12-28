import { User } from 'lucide-react'

import { can } from '@/access/access'
import type { WorkshopTask } from '@/api/types'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type TaskMechanicRunContext = {
  changeMechanic: (taskId: string, mechanicId: string | null) => void | Promise<void>
}

export type TaskMechanicLabels = {
  action: string
  likeOrder: string
}

/** Invoiced and cancelled orders do not offer the change. */
export function isTaskMechanicLockedStatus(status: string | null | undefined): boolean {
  return status === 'INVOICED' || status === 'CANCELLED'
}

/** AUT-4739: "change the mechanic of a task" in Cmd+K: pick the task, then the mechanic or "like the order". */
export function createTaskMechanicAction(
  tasks: ReadonlyArray<Pick<WorkshopTask, 'id' | 'title' | 'mechanic_id'>>,
  locked: boolean,
  mechanics: ReadonlyArray<{ id: string; name: string }>,
  labels: TaskMechanicLabels,
): EntityActionDefinition<{ id: string }, TaskMechanicRunContext> {
  const baseId = ENTITY_ACTION_IDS.workOrderTaskMechanic
  const choices = [{ id: null, name: labels.likeOrder }, ...mechanics]
  return {
    id: baseId,
    kind: 'run',
    label: labels.action,
    icon: User,
    isAllowed: (access) => can(access, 'workshop.board.assign'),
    isEnabled: () => !locked && tasks.length > 0 && mechanics.length > 0,
    children: tasks.map((task) => {
      const taskActionId = `${baseId}.${sanitizeActionIdSegment(task.id)}`
      const current = task.mechanic_id ?? null
      return {
        id: taskActionId,
        label: task.title,
        icon: User,
        children: choices.map((choice) => ({
          id: `${taskActionId}.${choice.id ? sanitizeActionIdSegment(choice.id) : 'likeOrder'}`,
          label: choice.name,
          icon: User,
          isEnabled: () => choice.id !== current,
          run: async (_record: { id: string }, context: TaskMechanicRunContext) => {
            await context.changeMechanic(task.id, choice.id)
          },
        })),
      }
    }),
    run: () => {},
  }
}
