import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { movedIds } from '@/features/workshop/move-item'
import type { EntityActionDefinition } from './entity-action'
import { createLineOrderActions, createTaskOrderActions, type LineOrderRunContext, type TaskOrderRunContext } from './task-order-actions'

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

describe('createLineOrderActions (AUT-4061)', () => {
  const lineTasks = [
    { id: 't1', title: 'Bremsen', lines: [{ id: 'p', description: 'Sattel' }, { id: 'c', description: 'Altteilpfand', linkedLineId: 'p' }] },
    { id: 't2', title: 'Ölservice', lines: [{ id: 'o', description: 'Motoröl' }] },
  ]
  const lineLabels = { copy: 'Position kopieren', move: 'Position verschieben', up: 'Nach oben', down: 'Nach unten' }
  const [copy, move] = createLineOrderActions(lineTasks, false, lineLabels)
  type Definition = EntityActionDefinition<typeof record, LineOrderRunContext>
  const childrenOf = (action: Definition) => action.children as Definition[]
  const context = () => ({ copyLine: vi.fn().mockResolvedValue(undefined), moveLine: vi.fn().mockResolvedValue(undefined) })

  it('names each line with its task and does not copy a core line on its own', async () => {
    expect(childrenOf(copy).map((child) => [child.label, child.isEnabled!(record)])).toEqual([
      ['Sattel · Bremsen', true],
      ['Altteilpfand · Bremsen', false],
      ['Motoröl · Ölservice', true],
    ])
    const run = context()
    await childrenOf(copy)[2].run!(record, run)
    expect(run.copyLine).toHaveBeenCalledWith('t2', 'o')
  })

  it('moves a line within its task, off at the ends', async () => {
    const [up, down] = childrenOf(move)
    expect(childrenOf(up).map((child) => child.isEnabled!(record))).toEqual([false, true, false])
    expect(childrenOf(down).map((child) => child.isEnabled!(record))).toEqual([true, false, false])
    const run = context()
    await childrenOf(down)[0].run!(record, run)
    expect(run.moveLine).toHaveBeenCalledWith('t1', ['c', 'p'])
  })

  it('skips a line the server sent without an id', () => {
    const lines = [{ description: 'Ohne Nummer' }, { id: 'o', description: 'Motoröl' }] as { id: string; description: string }[]
    const [copyAction, moveAction] = createLineOrderActions([{ id: 't', title: 'Service', lines }], false, lineLabels)
    expect(childrenOf(copyAction).map((child) => child.label)).toEqual(['Motoröl · Service'])
    expect(moveAction.isEnabled!(record)).toBe(false)
  })

  it('is off on a locked order and needs the right to edit lines', () => {
    for (const action of createLineOrderActions(lineTasks, true, lineLabels)) expect(action.isEnabled!(record)).toBe(false)
    for (const action of [copy, move]) {
      expect(action.isAllowed!(accessForRole('ADMIN'))).toBe(true)
      expect(action.isAllowed!(accessForRole('TECH'))).toBe(false)
    }
  })
})
