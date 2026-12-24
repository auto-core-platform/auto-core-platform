/** A signature as points, not pixels, so it can be redrawn whole after the pad changes size. */
type SignaturePoint = { x: number; y: number }

export type SignatureInk = {
  strokes: SignaturePoint[][]
  /** The check-in entries the customer had in front of them while signing. */
  basis: string
}

type Fit = { scale: number; dx: number; dy: number }

export const IDENTITY_FIT: Fit = { scale: 1, dx: 0, dy: 0 }

// Room for half a line plus anti-aliasing, so no stroke touches the border.
const EDGE = 3

export function createSignatureInk(): SignatureInk {
  return { strokes: [], basis: '' }
}

/** A tap without movement draws nothing, so it is not a signature. */
export function hasSignatureStrokes(ink: SignatureInk): boolean {
  return ink.strokes.some((stroke) => stroke.length > 1)
}

/**
 * Shrinks (one factor for both axes, never enlarges) and moves the strokes only as far as needed to lie inside the canvas.
 * Always derived from the stored points, so turning the device back restores the original picture.
 */
export function fitSignature(ink: SignatureInk, width: number, height: number): Fit {
  const points = ink.strokes.filter((stroke) => stroke.length > 1).flat()
  if (points.length === 0) return IDENTITY_FIT
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const inkWidth = Math.max(...xs) - left
  const inkHeight = Math.max(...ys) - top
  const scale = Math.min(1, (width - 2 * EDGE) / inkWidth, (height - 2 * EDGE) / inkHeight)
  const shift = (start: number, size: number, room: number) =>
    Math.min(Math.max(start * scale, EDGE), room - EDGE - size * scale) - start * scale
  return { scale, dx: shift(left, inkWidth, width), dy: shift(top, inkHeight, height) }
}

export function toCanvasPoint(point: SignaturePoint, fit: Fit): SignaturePoint {
  return { x: point.x * fit.scale + fit.dx, y: point.y * fit.scale + fit.dy }
}

export function toInkPoint(point: SignaturePoint, fit: Fit): SignaturePoint {
  return { x: (point.x - fit.dx) / fit.scale, y: (point.y - fit.dy) / fit.scale }
}

/** Dark ink on a pad that is always light (`theme-light` on the canvas): the stored image is rendered on white documents. */
export function applyPenStyle(ctx: CanvasRenderingContext2D) {
  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = 2.5
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
}

export function redrawSignature(canvas: HTMLCanvasElement, ink: SignatureInk): Fit {
  const fit = fitSignature(ink, canvas.width, canvas.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return fit
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  applyPenStyle(ctx)
  for (const [first, ...rest] of ink.strokes) {
    if (!first || rest.length === 0) continue
    const start = toCanvasPoint(first, fit)
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    for (const point of rest) {
      const next = toCanvasPoint(point, fit)
      ctx.lineTo(next.x, next.y)
    }
    ctx.stroke()
  }
  return fit
}
