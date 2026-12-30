import { ArrowDown, ArrowUp, ArrowUpDown, BadgeCheck, Copy, Gift, type LucideIcon } from 'lucide-react'

import { can } from '@/access/access'
import type { WorkshopTask } from '@/api/types'
import { canBeFree, needsFitmentCheck } from '@/components/workshop/line-mark-rules'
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

export type LineOrderLabels = Record<MoveDirection | 'copy' | 'move', string>

export type LineOrderRunContext = {
  copyLine: (taskId: string, lineId: string) => Promise<void>
  moveLine: (taskId: string, lineIds: string[]) => Promise<void>
}

export type LineOrderTask = {
  id: string
  title: string
  lines: ReadonlyArray<{ id: string; description: string; linkedLineId?: string | null }>
}

/** AUT-4061: Cmd+K "copy line" and "move line up/down": pick the line, named with its task. */
export function createLineOrderActions(
  tasks: ReadonlyArray<LineOrderTask>,
  locked: boolean,
  labels: LineOrderLabels,
): EntityActionDefinition<{ id: string }, LineOrderRunContext>[] {
  const rows = tasks.flatMap((task) => {
    // A line without an id cannot be named to the server, so it gets no entry.
    const lines = task.lines.filter((line) => line.id)
    const ids = lines.map((line) => line.id)
    return lines.map((line) => ({ line, taskId: task.id, ids, label: `${line.description} · ${task.title}` }))
  })
  const copyId = ENTITY_ACTION_IDS.workOrderLineCopy
  const moveId = ENTITY_ACTION_IDS.workOrderLineMove
  return [
    {
      id: copyId,
      kind: 'run',
      label: labels.copy,
      icon: Copy,
      isAllowed: (access) => can(access, 'workshop.task.lines.edit'),
      isEnabled: () => !locked && rows.length > 0,
      children: rows.map((row) => ({
        id: `${copyId}.${sanitizeActionIdSegment(row.line.id)}`,
        label: row.label,
        icon: Copy,
        // Core and deposit lines come with their part.
        isEnabled: () => !row.line.linkedLineId,
        run: async (_record: { id: string }, context: LineOrderRunContext) => {
          await context.copyLine(row.taskId, row.line.id)
        },
      })),
      run: () => {},
    },
    {
      id: moveId,
      kind: 'run',
      label: labels.move,
      icon: ArrowUpDown,
      isAllowed: (access) => can(access, 'workshop.task.lines.edit'),
      isEnabled: () => !locked && rows.some((row) => row.ids.length > 1),
      children: (['up', 'down'] as const).map((direction) => {
        const directionId = `${moveId}.${direction}`
        const Icon = direction === 'up' ? ArrowUp : ArrowDown
        return {
          id: directionId,
          label: labels[direction],
          icon: Icon,
          children: rows.map((row) => ({
            id: `${directionId}.${sanitizeActionIdSegment(row.line.id)}`,
            label: row.label,
            icon: Icon,
            isEnabled: () => movedIds(row.ids, row.line.id, direction) !== null,
            run: async (_record: { id: string }, context: LineOrderRunContext) => {
              const lineIds = movedIds(row.ids, row.line.id, direction)
              if (lineIds) await context.moveLine(row.taskId, lineIds)
            },
          })),
        }
      }),
      run: () => {},
    },
  ]
}

export type LineMarkLabels = Record<'free' | 'unfree' | 'fitment', string>

export type LineMarkRunContext = {
  setLineFree: (taskId: string, lineId: string, freeOfCharge: boolean) => Promise<void>
  confirmFitment: (taskId: string, lineId: string, itemNo: string) => Promise<void>
}

export type LineMarkTask = {
  id: string
  title: string
  lines: ReadonlyArray<Parameters<typeof canBeFree>[0] & { description: string; itemNo: string; isFreeOfCharge?: boolean }>
}

/** AUT-4775: Cmd+K "free of charge" and "fitment checked": pick the line, named with its task. */
export function createLineMarkActions(
  tasks: ReadonlyArray<LineMarkTask>,
  locked: boolean,
  labels: LineMarkLabels,
): EntityActionDefinition<{ id: string }, LineMarkRunContext>[] {
  const rows = tasks.flatMap((task) =>
    task.lines.filter((line) => line.id).map((line) => ({ line, taskId: task.id, label: `${line.description} · ${task.title}` })),
  )
  const action = (
    id: string,
    label: string,
    icon: LucideIcon,
    eligible: typeof rows,
    run: (row: (typeof rows)[number], context: LineMarkRunContext) => Promise<void>,
  ): EntityActionDefinition<{ id: string }, LineMarkRunContext> => ({
    id,
    kind: 'run',
    label,
    icon,
    isAllowed: (access) => can(access, 'workshop.task.lines.edit'),
    isEnabled: () => !locked && eligible.length > 0,
    children: eligible.map((row) => ({
      id: `${id}.${sanitizeActionIdSegment(row.line.id)}`,
      label: row.label,
      icon,
      run: (_record: { id: string }, context: LineMarkRunContext) => run(row, context),
    })),
    run: () => {},
  })
  return [
    action(
      ENTITY_ACTION_IDS.workOrderLineFree,
      labels.free,
      Gift,
      rows.filter(({ line }) => canBeFree(line) && !line.isFreeOfCharge),
      (row, context) => context.setLineFree(row.taskId, row.line.id, true),
    ),
    action(
      ENTITY_ACTION_IDS.workOrderLineUnfree,
      labels.unfree,
      Gift,
      rows.filter(({ line }) => canBeFree(line) && line.isFreeOfCharge),
      (row, context) => context.setLineFree(row.taskId, row.line.id, false),
    ),
    action(
      ENTITY_ACTION_IDS.workOrderLineFitmentCheck,
      labels.fitment,
      BadgeCheck,
      rows.filter(({ line }) => needsFitmentCheck(line)),
      (row, context) => context.confirmFitment(row.taskId, row.line.id, row.line.itemNo),
    ),
  ]
}
