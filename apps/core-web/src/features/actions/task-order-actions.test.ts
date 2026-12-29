import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { movedIds } from '@/features/workshop/move-item'
import type { EntityActionDefinition } from './entity-action'
import { createTaskOrderActions, type TaskOrderRunContext } from './task-order-actions'

const labels = { action: 'Aufgabe verschieben', up: 'Nach oben', down: 'Nach unten' }
const tasks = [
  { id: 'a', title: 'Ölservice' },
  { id: 'b', title: 'Bremsen' },
]
const record = { id: 'order-1' }

describe('movedIds', () => {
  it('moves one place and says null at the ends and for unknown ids', () => {
    expect(movedIds(['a', 'b', 'c'], 'b', 'up')).toEqual(['b', 'a', 'c'])
    expect(movedIds(['a', 'b', 'c'], 'b', 'down')).toEqual(['a', 'c', 'b'])
    expect(movedIds(['a', 'b'], 'a', 'up')).toBeNull()
    expect(movedIds(['a', 'b'], 'b', 'down')).toBeNull()
    expect(movedIds(['a', 'b'], 'x', 'down')).toBeNull()
  })
})

describe('createTaskOrderActions (AUT-4061)', () => {
  const [move] = createTaskOrderActions(tasks, false, labels)
  const childrenOf = (action: EntityActionDefinition<typeof record, TaskOrderRunContext>) => action.children as EntityActionDefinition<typeof record, TaskOrderRunContext>[]
  const [up, down] = childrenOf(move)

  it('offers each task per direction, off at the ends', () => {
    expect(childrenOf(up).map((child) => [child.label, child.isEnabled!(record)])).toEqual([['Ölservice', false], ['Bremsen', true]])
    expect(childrenOf(down).map((child) => child.isEnabled!(record))).toEqual([true, false])
  })

  it('runs the move of the chosen task', async () => {
    const moveTask = vi.fn().mockResolvedValue(undefined)
    await childrenOf(up)[1].run!(record, { moveTask })
    expect(moveTask).toHaveBeenCalledWith('b', 'up')
  })

  it('is off on a locked order and with a single task', () => {
    expect(createTaskOrderActions(tasks, true, labels)[0].isEnabled!(record)).toBe(false)
    expect(createTaskOrderActions(tasks.slice(0, 1), false, labels)[0].isEnabled!(record)).toBe(false)
  })

  it('needs the right to change tasks', () => {
    expect(move.isAllowed!(accessForRole('ADMIN'))).toBe(true)
    expect(move.isAllowed!(accessForRole('TECH'))).toBe(false)
  })
})
