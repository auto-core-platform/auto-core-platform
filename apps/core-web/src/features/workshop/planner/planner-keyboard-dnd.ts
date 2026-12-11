import {
  type CollisionDetection,
  type KeyboardCoordinateGetter,
  pointerWithin,
} from '@dnd-kit/core'

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
// Off-axis offset weighs more than distance along the axis, so Left/Right stays in the bay and Up/Down in the time column.
const CROSS_AXIS_WEIGHT = 10

/**
 * Arrow keys jump from slot to slot (Left/Right: previous/next slot in the row, Up/Down: neighbouring bay)
 * instead of moving the card by a fixed pixel step.
 */
export const plannerKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  const code = event.code
  if (!ARROWS.includes(code)) return undefined
  const { collisionRect, droppableRects, droppableContainers, over } = context
  // Rows differ in height (overlapping bookings double a bay row), so step from the slot the card is over, not from the card's centre.
  const origin = (over ? droppableRects.get(over.id) : undefined) ?? collisionRect
  if (!origin) return undefined
  event.preventDefault()

  const horizontal = code === 'ArrowLeft' || code === 'ArrowRight'
  const sign = code === 'ArrowLeft' || code === 'ArrowUp' ? -1 : 1
  const centre = { x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 }

  let best: { x: number; y: number; score: number } | null = null
  for (const container of droppableContainers.getEnabled()) {
    const rect = droppableRects.get(container.id)
    if (!rect) continue
    const beyondEdge = horizontal
      ? sign < 0 ? origin.left - rect.right : rect.left - origin.right
      : sign < 0 ? origin.top - rect.bottom : rect.top - origin.bottom
    if (beyondEdge < -1) continue
    const along = (horizontal ? rect.left + rect.width / 2 - centre.x : rect.top + rect.height / 2 - centre.y) * sign
    const cross = Math.abs(horizontal ? rect.top + rect.height / 2 - centre.y : rect.left + rect.width / 2 - centre.x)
    const score = along + cross * CROSS_AXIS_WEIGHT
    if (!best || score < best.score) best = { x: rect.left, y: rect.top, score }
  }
  return best ? { x: best.x, y: best.y } : currentCoordinates
}

/** Pointer drags hit-test the pointer; keyboard drags snap to the slot whose top-left corner is nearest the card's. */
export const plannerCollisionDetection: CollisionDetection = (args) => {
  if (args.pointerCoordinates) return pointerWithin(args)
  const { collisionRect, droppableRects, droppableContainers } = args
  let best: { id: (typeof droppableContainers)[number]['id']; distance: number } | null = null
  for (const container of droppableContainers) {
    const rect = droppableRects.get(container.id)
    if (!rect) continue
    const distance = Math.hypot(rect.left - collisionRect.left, rect.top - collisionRect.top)
    if (!best || distance < best.distance) best = { id: container.id, distance }
  }
  return best ? [{ id: best.id, data: { droppableContainer: droppableContainers.find((c) => c.id === best.id), value: best.distance } }] : []
}
