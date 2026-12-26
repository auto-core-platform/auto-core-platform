import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSignTradeInValue } from '@/api/vehicle-sale-trade-in-value'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type { CheckInSignaturePadHandle } from '@/features/workshop/check-in/CheckInSignaturePad'
import { useSignatureCanvas } from '@/features/workshop/check-in/useSignatureCanvas'
import { getErrorMessage } from '@/lib/error-utils'
import { useTradeInAction } from './use-trade-in-action'

export type TradeInApplyHooks = {
  /** Stores what the page still holds, before the value changes. */
  beforeApply: () => Promise<void>
  /** Shows the sale with its new value. */
  onApplied: () => Promise<void> | void
}

/** The customer's signature, drawn here or as a signed file; only with it the new value applies. */
export function TradeInSignature({
  saleId,
  revaluationId,
  beforeApply,
  onApplied,
}: { saleId: string; revaluationId: string } & TradeInApplyHooks) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const padRef = useRef<CheckInSignaturePadHandle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [hasInk, setHasInk] = useState(false)
  const { canvasRef, clearCanvas, startStroke, continueStroke, endStroke } = useSignatureCanvas({
    readOnly: false,
    padRef,
    onInkChange: setHasInk,
  })
  const sign = useSignTradeInValue(saleId)
  const { mutateAsync } = sign

  const apply = useCallback(
    async (signature: File) => {
      try {
        await beforeApply()
        await mutateAsync({ revaluationId, signature })
        toast.success(t('tradeInValue.signature.applied'))
        await onApplied()
      } catch (error) {
        toast.error(getErrorMessage(error, t('tradeInValue.saveFailed')))
      }
    },
    [beforeApply, mutateAsync, onApplied, revaluationId, t],
  )
  const applyDrawn = useCallback(() => {
    void padRef.current?.toPngBlob().then((blob) => {
      if (blob) return apply(new File([blob], 'unterschrift.png', { type: 'image/png' }))
    })
  }, [apply])
  const pickFile = useCallback(() => fileInput.current?.click(), [])

  const reason = hasInk ? null : t('tradeInValue.signature.missing')
  const drawn = useTradeInAction(saleId, 'sign', reason === null && !sign.isPending, applyDrawn)
  const upload = useTradeInAction(saleId, 'uploadSignature', !sign.isPending, pickFile)

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{t('tradeInValue.signature.draw')}</span>
        <Button data-action-exempt="ui-state" type="button" variant="outline" className="min-h-11" onClick={clearCanvas}>
          {t('tradeInValue.signature.clear')}
        </Button>
      </div>
      <canvas
        ref={canvasRef}
        className="theme-light h-40 w-full touch-none rounded-md border bg-card"
        aria-label={t('tradeInValue.signature.draw')}
        data-testid="trade-in-signature-canvas"
        onPointerDown={startStroke}
        onPointerMove={continueStroke}
        onPointerUp={endStroke}
        onPointerLeave={endStroke}
        onPointerCancel={endStroke}
      />
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,image/png"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('tradeInValue.signature.upload')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void apply(file)
        }}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <div className="space-y-1">
          <RegistryActionButton
            {...drawn}
            variant="default"
            loading={sign.isPending}
            className="min-h-11 w-full"
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          />
          <DisabledReason id={reasonId} reason={reason} />
        </div>
        <RegistryActionButton {...upload} className="min-h-11" />
      </div>
    </div>
  )
}
