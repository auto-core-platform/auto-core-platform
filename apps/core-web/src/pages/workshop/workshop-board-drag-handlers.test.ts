import { describe, expect, it, vi } from 'vitest'
import type { DragEndEvent } from '@dnd-kit/core'
import type { BoardOrder } from '@/api/workshop'
import { WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID } from './workshop-board-announcements'
import { createWorkshopBoardDragHandlers } from './workshop-board-drag-handlers'

const orders = [
  { id: 'o1', mechanicId: 'm1', bayId: 'b1' },
  { id: 'o2', mechanicId: null, bayId: null },
] as unknown as BoardOrder[]

const dragEnd = (active: string, over: string | null) =>
  ({ active: { id: active }, over: over ? { id: over } : null }) as unknown as DragEndEvent

function setup(viewMode: 'mechanic' | 'bay' | 'status') {
  const setActiveId = vi.fn()
  const assign = vi.fn()
  const handlers = createWorkshopBoardDragHandlers(viewMode, orders, setActiveId, assign, new Map([['m2', 'Max Mustermann']]))
  return { handlers, setActiveId, assign }
}

describe('createWorkshopBoardDragHandlers onDragEnd', () => {
  it('does not assign when dropped in the own mechanic column', () => {
    const { handlers, assign, setActiveId } = setup('mechanic')
    handlers.onDragEnd(dragEnd('o1', 'm1'))
    expect(assign).not.toHaveBeenCalled()
    expect(setActiveId).toHaveBeenCalledWith(null)
  })

  it('does not assign when dropped in the own bay column', () => {
    const { handlers, assign } = setup('bay')
    handlers.onDragEnd(dragEnd('o1', 'b1'))
    expect(assign).not.toHaveBeenCalled()
  })

  it('does not unassign an unassigned order dropped on the unassigned column', () => {
    const { handlers, assign } = setup('mechanic')
    handlers.onDragEnd(dragEnd('o2', WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID))
    expect(assign).not.toHaveBeenCalled()
  })

  it('assigns when dropped in another mechanic column', () => {
    const { handlers, assign } = setup('mechanic')
    handlers.onDragEnd(dragEnd('o1', 'm2'))
    expect(assign).toHaveBeenCalledWith('o1', { kind: 'mechanic', id: 'm2', label: 'Max Mustermann' })
  })

  it('names the bay (not its id) when dropped in a bay column', () => {
    const setActiveId = vi.fn()
    const assign = vi.fn()
    const handlers = createWorkshopBoardDragHandlers('bay', orders, setActiveId, assign, new Map([['b2', 'Hebebühne 2']]))
    handlers.onDragEnd(dragEnd('o1', 'b2'))
    expect(assign).toHaveBeenCalledWith('o1', { kind: 'bay', id: 'b2', label: 'Hebebühne 2' })
  })

  it('never uses the column id as label when the name is unknown', () => {
    const { handlers, assign } = setup('mechanic')
    handlers.onDragEnd(dragEnd('o1', 'a071ec16-7aa7-4399-9a2c-77de9789ebff'))
    expect(assign).toHaveBeenCalledWith('o1', expect.objectContaining({ label: '' }))
  })

  it('unassigns when an assigned order is dropped on the unassigned column', () => {
    const { handlers, assign } = setup('mechanic')
    handlers.onDragEnd(dragEnd('o1', WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID))
    expect(assign).toHaveBeenCalledWith('o1', null)
  })

  it('ignores drops outside any column and in the status view', () => {
    expect(setup('mechanic').assign).not.toHaveBeenCalled()
    const outside = setup('mechanic')
    outside.handlers.onDragEnd(dragEnd('o1', null))
    expect(outside.assign).not.toHaveBeenCalled()
    const status = setup('status')
    status.handlers.onDragEnd(dragEnd('o1', 'm2'))
    expect(status.assign).not.toHaveBeenCalled()
  })
})
