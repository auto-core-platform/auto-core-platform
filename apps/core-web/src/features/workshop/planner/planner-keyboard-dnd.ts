import {
  type CollisionDetection,
  type KeyboardCoordinateGetter,
  pointerWithin,
} from '@dnd-kit/core'

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
// Off-axis offset weighs more than distance along the axis, so Left/Right stays in the bay and Up/Down in the time column.
const CROSS_AXIS_WEIGHT = 10

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number }

const centreOf = (rect: Rect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })

/** Distance the candidate lies beyond the origin's edge in the key's direction (negative = overlapping or behind). */
function distanceBeyondEdge(origin: Rect, rect: Rect, horizontal: boolean, sign: number): number {
  if (horizontal) return sign < 0 ? origin.left - rect.right : rect.left - origin.right
  return sign < 0 ? origin.top - rect.bottom : rect.top - origin.bottom
}

/** Lower is better: close along the key's axis, and strongly penalised for leaving the row (or column). */
function slotScore(origin: Rect, rect: Rect, horizontal: boolean, sign: number): number | null {
  if (distanceBeyondEdge(origin, rect, horizontal, sign) < -1) return null
  const from = centreOf(origin)
  const to = centreOf(rect)
  const along = (horizontal ? to.x - from.x : to.y - from.y) * sign
  const cross = Math.abs(horizontal ? to.y - from.y : to.x - from.x)
  return along + cross * CROSS_AXIS_WEIGHT
}

/**
 * Arrow keys jump from slot to slot (Left/Right: previous/next slot in the row, Up/Down: neighbouring bay)
 * instead of moving the card by a fixed pixel step. Rows differ in height (overlapping bookings double a bay
 * row), so it steps from the slot the card is over, not from the card's centre.
 */
export const plannerKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  if (!ARROWS.includes(event.code)) return undefined
  const { collisionRect, droppableRects, droppableContainers, over } = context
  const origin = (over ? droppableRects.get(over.id) : undefined) ?? collisionRect
  if (!origin) return undefined
  event.preventDefault()

  const horizontal = event.code === 'ArrowLeft' || event.code === 'ArrowRight'
  const sign = event.code === 'ArrowLeft' || event.code === 'ArrowUp' ? -1 : 1
  let best: { x: number; y: number; score: number } | null = null
  for (const container of droppableContainers.getEnabled()) {
    const rect = droppableRects.get(container.id)
    const score = rect ? slotScore(origin, rect, horizontal, sign) : null
    if (rect && score !== null && (!best || score < best.score)) best = { x: rect.left, y: rect.top, score }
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
