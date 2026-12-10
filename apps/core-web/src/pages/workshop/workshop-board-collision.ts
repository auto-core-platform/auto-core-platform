import { pointerWithin, rectIntersection, type CollisionDetection } from '@dnd-kit/core'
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
