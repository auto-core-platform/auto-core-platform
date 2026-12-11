import { describe, expect, it } from 'vitest'
import type { CollisionDetection, KeyboardCoordinateGetter } from '@dnd-kit/core'
import { plannerCollisionDetection, plannerKeyboardCoordinates } from './planner-keyboard-dnd'

const rect = (left: number, top: number, width = 100, height = 50) => ({
  left, top, width, height, right: left + width, bottom: top + height,
})
// Bay 1: a single row of two slots; bay 2: one double-height row of two slots.
const rects = new Map([
  ['b1-a', rect(0, 0)], ['b1-b', rect(100, 0)],
  ['b2-a', rect(0, 50, 100, 100)], ['b2-b', rect(100, 50, 100, 100)],
])
const containers = Array.from(rects.keys()).map((id) => ({ id }))
const droppableContainers = Object.assign([...containers], { getEnabled: () => containers })

function press(code: string, overId: string) {
  const call = plannerKeyboardCoordinates as (...a: unknown[]) => ReturnType<KeyboardCoordinateGetter>
  return call(
    { code, preventDefault: () => undefined },
    {
      active: 'x',
      currentCoordinates: { x: -1, y: -1 },
      context: { collisionRect: rects.get(overId), droppableRects: rects, droppableContainers, over: { id: overId } },
    },
  )
}

describe('plannerKeyboardCoordinates', () => {
  it('Left/Right steps to the neighbouring slot in the same row', () => {
    expect(press('ArrowRight', 'b1-a')).toEqual({ x: 100, y: 0 })
    expect(press('ArrowLeft', 'b2-b')).toEqual({ x: 0, y: 50 })
  })

  it('Up/Down steps to the neighbouring bay even when row heights differ', () => {
    expect(press('ArrowDown', 'b1-b')).toEqual({ x: 100, y: 50 })
    expect(press('ArrowUp', 'b2-a')).toEqual({ x: 0, y: 0 })
  })

  it('stays put at the edge and ignores other keys', () => {
    expect(press('ArrowUp', 'b1-a')).toEqual({ x: -1, y: -1 })
    expect(press('KeyA', 'b1-a')).toBeUndefined()
  })
})

describe('plannerCollisionDetection', () => {
  it('snaps a keyboard drag to the slot with the nearest top-left corner', () => {
    const detect = plannerCollisionDetection as (a: unknown) => ReturnType<CollisionDetection>
    const hits = detect({
      pointerCoordinates: null,
      collisionRect: rect(98, 52),
      droppableRects: rects,
      droppableContainers: Object.assign([...containers], { find: (fn: (c: { id: string }) => boolean) => containers.find(fn) }),
    })
    expect(hits[0]?.id).toBe('b2-b')
  })
})
