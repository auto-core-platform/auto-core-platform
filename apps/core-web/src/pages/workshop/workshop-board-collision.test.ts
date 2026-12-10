import { describe, expect, it } from 'vitest'
import type { CollisionDescriptor, Collision } from '@dnd-kit/core'
import { workshopBoardCollisionDetection } from './workshop-board-collision'
import { WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID } from './workshop-board-announcements'

type Args = Parameters<typeof workshopBoardCollisionDetection>[0]

function rect(left: number, width: number) {
  return { top: 0, left, right: left + width, bottom: 400, width, height: 400 }
}

function run(pointer: { x: number; y: number } | null): Collision[] {
  const containers = [
    { id: WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID, rect: { current: rect(0, 288) } },
    { id: 'm-hidden', rect: { current: rect(100, 288) } },
    { id: 'm-visible', rect: { current: rect(400, 288) } },
  ]
  const args = {
    active: { id: 'o1', data: { current: undefined }, rect: { current: { initial: null, translated: null } } },
    collisionRect: rect(20, 100),
    droppableRects: new Map(containers.map((c) => [c.id, c.rect.current])),
    droppableContainers: containers,
    pointerCoordinates: pointer,
  } as unknown as Args
  return workshopBoardCollisionDetection(args) as CollisionDescriptor[]
}

describe('workshopBoardCollisionDetection', () => {
  it('prefers the pinned unassigned lane over a column hidden underneath it', () => {
    expect(run({ x: 150, y: 50 }).map((c) => c.id)).toEqual([WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID])
  })

  it('resolves a column outside the pinned lane by pointer', () => {
    expect(run({ x: 500, y: 50 }).map((c) => c.id)).toEqual(['m-visible'])
  })

  it('falls back to rectangle intersection without a pointer (keyboard)', () => {
    const ids = run(null).map((c) => c.id)
    expect(ids).toContain(WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID)
    expect(ids).not.toContain('m-visible')
  })
})
