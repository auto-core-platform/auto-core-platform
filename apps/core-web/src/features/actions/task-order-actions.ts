import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'

import { can } from '@/access/access'
import type { WorkshopTask } from '@/api/types'
import { movedIds, type MoveDirection } from '@/features/workshop/move-item'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type TaskOrderLabels = Record<MoveDirection | 'action', string>

export type TaskOrderRunContext = {
  moveTask: (taskId: string, direction: MoveDirection) => Promise<void>
}

/** AUT-4061: Cmd+K "move task up/down": pick the direction, then the task. */
export function createTaskOrderActions(
  tasks: ReadonlyArray<Pick<WorkshopTask, 'id' | 'title'>>,
  locked: boolean,
  labels: TaskOrderLabels,
): EntityActionDefinition<{ id: string }, TaskOrderRunContext>[] {
  const ids = tasks.map((task) => task.id)
  const baseId = ENTITY_ACTION_IDS.workOrderTaskMove
  return [
    {
      id: baseId,
      kind: 'run',
      label: labels.action,
      icon: ArrowUpDown,
      isAllowed: (access) => can(access, 'workshop.task.update'),
      isEnabled: () => !locked && tasks.length > 1,
      children: (['up', 'down'] as const).map((direction) => {
        const directionId = `${baseId}.${direction}`
        const Icon = direction === 'up' ? ArrowUp : ArrowDown
        return {
          id: directionId,
          label: labels[direction],
          icon: Icon,
          children: tasks.map((task) => ({
            id: `${directionId}.${sanitizeActionIdSegment(task.id)}`,
            label: task.title,
            icon: Icon,
            isEnabled: () => movedIds(ids, task.id, direction) !== null,
            run: async (_record: { id: string }, context: TaskOrderRunContext) => {
              await context.moveTask(task.id, direction)
            },
          })),
        }
      }),
      run: () => {},
    },
  ]
}
