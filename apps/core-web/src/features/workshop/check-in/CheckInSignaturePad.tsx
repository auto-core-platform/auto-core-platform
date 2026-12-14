import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { cn } from '@/lib/utils'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

export type CheckInSignaturePadHandle = {
  hasInk: () => boolean
  toPngBlob: () => Promise<Blob | null>
  clear: () => void
}

type Props = {
  readOnly: boolean
  signedByName: string
  onSignedByNameChange: (value: string) => void
  acknowledged: boolean
  onAcknowledgedChange: (value: boolean) => void
  padRef: React.RefObject<CheckInSignaturePadHandle | null>
  signaturePreviewUrl?: string | null
  onSignatureCanvasClear?: () => void
  /** Tells a parent whether the canvas holds a drawing, so it can enable its action without reading the canvas. */
  onSignatureInkChange?: (hasInk: boolean) => void
  /** Receipt use: replaces the check-in title, notice and acknowledgement checkbox. */
  intro?: React.ReactNode
}

function SignatureSurface({ readOnly, previewUrl, canvasRef, handlers }: {
  readOnly: boolean | undefined
  previewUrl: string | null | undefined
  canvasRef: React.RefObject<HTMLCanvasElement | null>
  handlers: React.DOMAttributes<HTMLCanvasElement>
}) {
  const { t } = useTranslation('workshop')
  if (readOnly && previewUrl) {
    return (
      <img
        src={previewUrl}
        alt={t('checkIn.review.signatureImageAlt')}
        className="theme-light h-40 w-full rounded-md border border-muted bg-card object-contain"
      />
    )
  }
  return (
    <canvas
      ref={canvasRef}
      className="theme-light h-40 w-full touch-none rounded-md border border-muted bg-card"
      aria-label={t('checkIn.review.signatureCanvasAria')}
      data-testid="check-in-signature-canvas"
      {...handlers}
    />
  )
}

function CanvasHint({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return <p className="text-sm text-muted-foreground">{t('checkIn.review.signatureCanvasHint')}</p>
}

function useReportInk(hasInk: boolean, report: ((hasInk: boolean) => void) | undefined) {
  useEffect(() => report?.(hasInk), [hasInk, report])
}

function clientPoint(
  canvas: HTMLCanvasElement,
  event: PointerEvent,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect()
  const scaleX = canvas.width / rect.width
  const scaleY = canvas.height / rect.height
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY,
  }
}

const requiredClass = (readOnly: boolean | undefined) => (readOnly ? undefined : REQUIRED_LABEL_CLASS)

function CheckInIntro(props: Pick<Props, 'readOnly' | 'acknowledged' | 'onAcknowledgedChange'>) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <h3 className="text-lg font-medium">{t('checkIn.review.signatureTitle')}</h3>
      <CheckInAcknowledgement {...props} />
    </>
  )
}

function CheckInAcknowledgement({
  readOnly,
  acknowledged,
  onAcknowledgedChange,
}: Pick<Props, 'readOnly' | 'acknowledged' | 'onAcknowledgedChange'>) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">{t('checkIn.review.signatureSimpleEsignNotice')}</p>
      <p
        className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
        data-testid="check-in-signature-legal-placeholder"
      >
        {t('checkIn.review.signatureAcknowledgementLegal')}
      </p>
      <div className="mt-4 flex items-start gap-3">
        <Checkbox
          id="check-in-acknowledged"
          className="mt-1 min-h-11 min-w-11"
          checked={acknowledged}
          disabled={readOnly}
          onCheckedChange={(value) => onAcknowledgedChange(value === true)}
          aria-label={t('checkIn.review.signatureAcknowledgementAria')}
          aria-required={!readOnly}
        />
        <Label htmlFor="check-in-acknowledged" className={cn('text-sm leading-snug', requiredClass(readOnly))}>
          {t('checkIn.review.signatureAcknowledgementLabel')}
        </Label>
      </div>
    </>
  )
}

export function CheckInSignaturePad({
  readOnly,
  signedByName,
  onSignedByNameChange,
  acknowledged,
  onAcknowledgedChange,
  padRef,
  signaturePreviewUrl,
  onSignatureCanvasClear,
  onSignatureInkChange,
  intro,
}: Props) {
  const { t } = useTranslation('workshop')
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const hasInkRef = useRef(false)
  const [hasInk, setHasInk] = useState(false)
  useReportInk(hasInk, onSignatureInkChange)

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    const rect = canvas.getBoundingClientRect()
    const width = Math.max(320, Math.floor(rect.width))
    const height = Math.max(160, Math.floor(rect.height))
    if (canvas.width !== width || canvas.height !== height) {
      const ctx = canvas.getContext('2d')
      const image = ctx?.getImageData(0, 0, canvas.width, canvas.height)
      canvas.width = width
      canvas.height = height
      if (image && ctx) {
        ctx.putImageData(image, 0, 0)
      }
    }
  }, [])

  useEffect(() => {
    resizeCanvas()
    window.addEventListener('resize', resizeCanvas)
    return () => window.removeEventListener('resize', resizeCanvas)
  }, [resizeCanvas])

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) {
      return
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    hasInkRef.current = false
    setHasInk(false)
    onSignatureCanvasClear?.()
  }, [onSignatureCanvasClear])

  const canvasHasInk = useCallback(() => {
    if (hasInkRef.current) {
      return true
    }
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || canvas.width === 0 || canvas.height === 0) {
      return false
    }
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] > 0) {
        return true
      }
    }
    return false
  }, [])

  useEffect(() => {
    padRef.current = {
      hasInk: canvasHasInk,
      toPngBlob: async () => {
        const canvas = canvasRef.current
        if (!canvas || !canvasHasInk()) {
          return null
        }
        return new Promise((resolve) => {
          canvas.toBlob((blob) => resolve(blob), 'image/png')
        })
      },
      clear: clearCanvas,
    }
  }, [canvasHasInk, clearCanvas, padRef])

  const startStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) {
      return
    }
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) {
      return
    }
    canvas.setPointerCapture(event.pointerId)
    drawingRef.current = true
    const { x, y } = clientPoint(canvas, event.nativeEvent)
    // Dark ink on a pad that is always light (`theme-light` on the canvas): the stored image is rendered on white documents.
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  const continueStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || readOnly) {
      return
    }
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) {
      return
    }
    const { x, y } = clientPoint(canvas, event.nativeEvent)
    ctx.lineTo(x, y)
    ctx.stroke()
    if (!hasInkRef.current) {
      hasInkRef.current = true
      setHasInk(true)
    }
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

  return (
    <section
      className="rounded-lg border border-muted bg-background p-4"
      data-testid="check-in-signature-slot"
      aria-label={t('checkIn.review.signatureSectionAria')}
    >
      {intro ?? (
        <CheckInIntro readOnly={readOnly} acknowledged={acknowledged} onAcknowledgedChange={onAcknowledgedChange} />
      )}

      <div className="mt-4 space-y-2">
        <Label htmlFor="check-in-signed-by-name" className={requiredClass(readOnly)}>{t('checkIn.review.signedByName')}</Label>
        <Input
          id="check-in-signed-by-name"
          className="min-h-11"
          value={signedByName}
          disabled={readOnly}
          aria-required={!readOnly}
          maxLength={200}
          onChange={(event) => onSignedByNameChange(event.target.value)}
          autoComplete="name"
          data-testid="check-in-signed-by-name"
        />
      </div>

      <div className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label className={requiredClass(readOnly)}>{t('checkIn.review.signatureDrawLabel')}</Label>
          {!readOnly && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              data-testid="check-in-signature-clear"
              onClick={clearCanvas}
            >
              {t('checkIn.review.signatureClear')}
            </Button>
          )}
        </div>
        <SignatureSurface
          readOnly={readOnly}
          previewUrl={signaturePreviewUrl}
          canvasRef={canvasRef}
          handlers={{ onPointerDown: startStroke, onPointerMove: continueStroke, onPointerUp: endStroke, onPointerLeave: endStroke, onPointerCancel: endStroke }}
        />
        <CanvasHint show={!readOnly && !hasInk} />
      </div>
    </section>
  )
}
