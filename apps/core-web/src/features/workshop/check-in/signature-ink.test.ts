import { describe, expect, it } from 'vitest'
import {
  createSignatureInk,
  fitSignature,
  hasSignatureStrokes,
  toCanvasPoint,
  toInkPoint,
  type SignatureInk,
} from './signature-ink'

const signed = (...points: Array<[number, number]>): SignatureInk => ({
  strokes: [points.map(([x, y]) => ({ x, y }))],
  basis: '',
})

describe('signature ink', () => {
  it('counts neither an empty pad nor a tap as a signature', () => {
    expect(hasSignatureStrokes(createSignatureInk())).toBe(false)
    expect(hasSignatureStrokes(signed([10, 10]))).toBe(false)
    expect(hasSignatureStrokes(signed([10, 10], [20, 20]))).toBe(true)
  })

  it('leaves strokes that fit exactly where they were drawn', () => {
    expect(fitSignature(signed([30, 40], [200, 90]), 730, 158)).toEqual({ scale: 1, dx: 0, dy: 0 })
    expect(fitSignature(createSignatureInk(), 320, 158)).toEqual({ scale: 1, dx: 0, dy: 0 })
  })

  it('shrinks a too wide signature by one factor so every point is inside', () => {
    const ink = signed([30, 40], [700, 120])
    const fit = fitSignature(ink, 320, 158)
    expect(fit.scale).toBeCloseTo(314 / 670)
    const [start, end] = ink.strokes[0].map((point) => toCanvasPoint(point, fit))
    expect(start.x).toBeCloseTo(3)
    expect(end.x).toBeCloseTo(317)
    expect((end.y - start.y) / (end.x - start.x)).toBeCloseTo(80 / 670)
  })

  it('only moves a small signature from the right edge, without shrinking it', () => {
    const fit = fitSignature(signed([600, 40], [700, 90]), 320, 158)
    expect(fit).toEqual({ scale: 1, dx: -383, dy: 0 })
  })

  it('maps a point drawn on the shrunk pad back to the stored coordinates', () => {
    const fit = { scale: 0.5, dx: 4, dy: -6 }
    expect(toInkPoint(toCanvasPoint({ x: 100, y: 80 }, fit), fit)).toEqual({ x: 100, y: 80 })
  })
})
