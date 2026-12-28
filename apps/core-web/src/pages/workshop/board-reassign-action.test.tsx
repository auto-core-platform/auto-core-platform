import { describe, expect, it } from 'vitest'
import { boardReassignAction } from './board-reassign-action'
import type { WorkshopBoardColumnModel } from './workshop-board-model'

const column = (presenceStatus: string | undefined) =>
  ({ id: 'max', presence: presenceStatus && { presenceStatus } }) as unknown as WorkshopBoardColumnModel

describe('boardReassignAction (AUT-3753)', () => {
  it('is offered only for a mechanic on leave and only to assigners', () => {
    expect(boardReassignAction(column('ON_LEAVE'), true, undefined)).toBeDefined()
    expect(boardReassignAction(column('PRESENT'), true, undefined)).toBeUndefined()
    expect(boardReassignAction(column(undefined), true, undefined)).toBeUndefined()
    expect(boardReassignAction(column('ON_LEAVE'), false, undefined)).toBeUndefined()
  })
})
