import { describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { isStatusStepDrop, offeredBoardStep, statusDropBlockOf } from './workshop-board-next-step'

const ALL = { canAccept: true, canFinish: true }
const NONE = { canAccept: false, canFinish: false }

const order = (status: string, nextStep: BoardOrder['nextStep'], extra: Partial<BoardOrder> = {}) =>
  ({ id: 'o', status, nextStep, tasks: [], partsStatus: 'READY', estimateState: null, ...extra }) as BoardOrder

const accept = { kind: 'ACCEPT', taskId: null, blockedReason: null, openTaskCount: 0 } as const
const finish = { kind: 'FINISH', taskId: 't', blockedReason: null, openTaskCount: 1 } as const
const COLUMNS = ['scheduled', 'intake', 'inProgress', 'waiting', 'done']

const blocks = (subject: BoardOrder, access = ALL) =>
  COLUMNS.map((column) => statusDropBlockOf(subject, column, access))

describe('workshop board next step (AUT-3757)', () => {
  it('allows a planned order only into Annahme', () => {
    expect(blocks(order('SCHEDULED', accept))).toEqual([null, null, 'derived', 'automatic', 'acceptFirst'])
    expect(isStatusStepDrop(order('SCHEDULED', accept), 'intake', ALL)).toBe(true)
    expect(isStatusStepDrop(order('SCHEDULED', accept), 'done', ALL)).toBe(false)
  })

  it('allows an order in work only into Fertig', () => {
    expect(blocks(order('IN_PROGRESS', finish))).toEqual(['noReturn', 'noReturn', null, 'automatic', null])
    expect(isStatusStepDrop(order('IN_PROGRESS', finish), 'done', ALL)).toBe(true)
  })

  it.each([
    ['OPEN_TASKS', 'openTasks'],
    ['NO_TASKS', 'noTasks'],
    ['CAR_WITH_CUSTOMER', 'carAway'],
  ] as const)('names why Fertig is closed for %s', (blockedReason, expected) => {
    const subject = order('IN_PROGRESS', { ...finish, taskId: null, blockedReason })
    expect(statusDropBlockOf(subject, 'done', ALL)).toBe(expected)
    expect(isStatusStepDrop(subject, 'done', ALL)).toBe(false)
  })

  it('offers nothing without the permission', () => {
    expect(offeredBoardStep(order('SCHEDULED', accept), NONE)).toBeNull()
    expect(statusDropBlockOf(order('SCHEDULED', accept), 'intake', NONE)).toBe('noPermission')
    expect(statusDropBlockOf(order('INTAKE', finish), 'done', NONE)).toBe('noPermission')
  })

  it('has no step and no blocked column for a finished order, so invoicing is never offered', () => {
    const done = order('COMPLETED', null)
    expect(offeredBoardStep(done, ALL)).toBeNull()
    expect(blocks(done)).toEqual([null, null, null, null, null])
    expect(isStatusStepDrop(done, 'done', ALL)).toBe(false)
  })
})
