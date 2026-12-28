import { describe, expect, it } from 'vitest'
import { boardReassignAction } from './board-reassign-action'
import type { WorkshopBoardColumnModel } from './workshop-board-model'

const column = (presenceStatus: string | undefined, leaveDayPart: string | null = null) =>
  ({ id: 'max', presence: presenceStatus && { presenceStatus, leaveDayPart } }) as unknown as WorkshopBoardColumnModel

describe('boardReassignAction (AUT-3753)', () => {
  it('is offered only for a mechanic on leave and only to assigners', () => {
    expect(boardReassignAction(column('ON_LEAVE'), true, undefined)).toBeDefined()
    expect(boardReassignAction(column('PRESENT'), true, undefined)).toBeUndefined()
    expect(boardReassignAction(column(undefined), true, undefined)).toBeUndefined()
    expect(boardReassignAction(column('ON_LEAVE'), false, undefined)).toBeUndefined()
  })

  it('is not offered on a half-day absence', () => {
    expect(boardReassignAction(column('ON_LEAVE', 'MORNING'), true, undefined)).toBeUndefined()
    expect(boardReassignAction(column('ON_LEAVE', 'AFTERNOON'), true, undefined)).toBeUndefined()
    expect(boardReassignAction(column('ON_LEAVE', 'FULL'), true, undefined)).toBeDefined()
  })
})
