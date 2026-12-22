import { useCallback, useEffect, useRef } from 'react'
import type { CheckInSignaturePadHandle } from './CheckInSignaturePad'
import {
  IDENTITY_FIT,
  applyPenStyle,
  createSignatureInk,
  hasSignatureStrokes,
  redrawSignature,
  toCanvasPoint,
  toInkPoint,
  type SignatureInk,
} from './signature-ink'

type Options = {
  readOnly: boolean
  padRef: React.RefObject<CheckInSignaturePadHandle | null>
  onInkChange?: (hasInk: boolean) => void
  onSignatureCanvasClear?: () => void
  /** Outlives the pad, so the signature survives leaving the step. */
  inkRef?: React.RefObject<SignatureInk>
  /** Ink signed against other entries is dropped when the pad opens. */
  inkBasis?: string
}

function clientPoint(canvas: HTMLCanvasElement, event: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect()
  return {
    x: (event.clientX - rect.left) * (canvas.width / rect.width),
    y: (event.clientY - rect.top) * (canvas.height / rect.height),
  }
}

export function useSignatureCanvas({
  readOnly,
  padRef,
  onInkChange,
  onSignatureCanvasClear,
  inkRef: keptInkRef,
  inkBasis = '',
}: Options) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const fitRef = useRef(IDENTITY_FIT)
  const restoredRef = useRef(false)
  const ownInkRef = useRef(createSignatureInk())
  const inkRef = keptInkRef ?? ownInkRef

  const redraw = useCallback(() => {
    if (canvasRef.current) fitRef.current = redrawSignature(canvasRef.current, inkRef.current)
  }, [inkRef])

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    const rect = canvas.getBoundingClientRect()
    // Same pixels as on screen: a wider backing store than the element would store the strokes stretched.
    const width = Math.floor(rect.width) || 320
    const height = Math.floor(rect.height) || 160
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      redraw()
    }
  }, [redraw])

  useEffect(() => {
    resizeCanvas()
    const canvas = canvasRef.current
    if (!canvas) return
    // The element, not the window: the layout can still move after the window `resize` event (sidebar folding).
    const observer = new ResizeObserver(resizeCanvas)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [resizeCanvas])

  // Once per opening of the pad: entries changing while it is open do not wipe the ink under the customer's eyes.
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    if (!hasSignatureStrokes(inkRef.current)) return
    if (inkRef.current.basis !== inkBasis) {
      inkRef.current.strokes = []
      redraw()
      onSignatureCanvasClear?.()
      return
    }
    redraw()
    onInkChange?.(true)
  }, [inkRef, inkBasis, redraw, onInkChange, onSignatureCanvasClear])

  const clearCanvas = useCallback(() => {
    inkRef.current.strokes = []
    redraw()
    onInkChange?.(false)
    onSignatureCanvasClear?.()
  }, [inkRef, redraw, onSignatureCanvasClear, onInkChange])

  useEffect(() => {
    padRef.current = {
      hasInk: () => hasSignatureStrokes(inkRef.current),
      toPngBlob: async () => {
        const canvas = canvasRef.current
        if (!canvas || !hasSignatureStrokes(inkRef.current)) {
          return null
        }
        return new Promise((resolve) => {
          canvas.toBlob((blob) => resolve(blob), 'image/png')
        })
      },
      clear: clearCanvas,
    }
  }, [inkRef, clearCanvas, padRef])

  const startStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (readOnly || !canvas) {
      return
    }
    canvas.setPointerCapture(event.pointerId)
    drawingRef.current = true
    inkRef.current.strokes.push([toInkPoint(clientPoint(canvas, event.nativeEvent), fitRef.current)])
  }

  const continueStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    const stroke = inkRef.current.strokes.at(-1)
    if (!drawingRef.current || readOnly || !canvas || !stroke) {
      return
    }
    const point = clientPoint(canvas, event.nativeEvent)
    const from = toCanvasPoint(stroke[stroke.length - 1], fitRef.current)
    stroke.push(toInkPoint(point, fitRef.current))
    inkRef.current.basis = inkBasis
    const ctx = canvas.getContext('2d')
    if (ctx) {
      applyPenStyle(ctx)
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(point.x, point.y)
      ctx.stroke()
    }
    onInkChange?.(true)
  }

  const endStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) {
      return
    }
    drawingRef.current = false
    const canvas = canvasRef.current
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId)
    }
  }

  return { canvasRef, clearCanvas, startStroke, continueStroke, endStroke }
}
