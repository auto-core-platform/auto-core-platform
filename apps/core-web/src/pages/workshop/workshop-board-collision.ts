import { pointerWithin, rectIntersection, type AutoScrollOptions, type CollisionDetection } from '@dnd-kit/core'
import { WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID } from './workshop-board-announcements'

/**
 * The pinned "Unassigned" lane overlaps mechanic columns that scrolled underneath it, so it wins
 * whenever the pointer is on it. Otherwise the pointer decides; keyboard drags (no pointer) keep
 * the default rectangle intersection.
 */
export const workshopBoardCollisionDetection: CollisionDetection = (args) => {
  if (!args.pointerCoordinates) return rectIntersection(args)
  const hits = pointerWithin(args)
  const pinned = hits.find((hit) => hit.id === WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID)
  return pinned ? [pinned] : hits
}

/**
 * The board only scrolls when the pointer is very close to an edge, and slowly. With the dnd-kit
 * defaults (20 % of the width) resting on the last visible column scrolled it away (AUT-3737).
 * The vertical threshold stays at the default.
 */
export const workshopBoardAutoScroll: AutoScrollOptions = {
  threshold: { x: 0.03, y: 0.2 },
  acceleration: 4,
}
