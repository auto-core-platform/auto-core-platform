import { useImperativeHandle, useRef, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import type { CheckInSignaturePadHandle } from '@/features/workshop/check-in/CheckInSignaturePad'
import { useSignatureCanvas } from '@/features/workshop/check-in/useSignatureCanvas'

export type DriverSignatureHandle = { toDataUrl: () => Promise<string | undefined> }

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Drawing pad of the driver's signature; empty when nothing was drawn. */
export function DriverSignature({ handleRef, onEdit }: { handleRef: Ref<DriverSignatureHandle>; onEdit: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const padRef = useRef<CheckInSignaturePadHandle | null>(null)
  const { canvasRef, clearCanvas, startStroke, continueStroke, endStroke } = useSignatureCanvas({
    readOnly: false,
    padRef,
  })
  useImperativeHandle(handleRef, () => ({
    toDataUrl: async () => {
      const blob = await padRef.current?.toPngBlob()
      return blob ? blobToDataUrl(blob) : undefined
    },
  }))

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label>{t('arrival.signature')}</Label>
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => {
            onEdit()
            clearCanvas()
          }}>
          {t('arrival.signatureClear')}
        </Button>
      </div>
      <canvas
        ref={canvasRef}
        className="theme-light h-40 w-full touch-none rounded-md border border-muted bg-card"
        aria-label={t('arrival.signature')}
        onPointerDown={(event) => {
          onEdit()
          startStroke(event)
        }}
        onPointerMove={continueStroke}
        onPointerUp={endStroke}
        onPointerLeave={endStroke}
        onPointerCancel={endStroke}
      />
    </div>
  )
}
