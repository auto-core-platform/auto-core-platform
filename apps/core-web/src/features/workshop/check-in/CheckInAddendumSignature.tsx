import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

import type { CheckInSignaturePadHandle } from './CheckInSignaturePad'
import { useSignatureCanvas } from './useSignatureCanvas'

type Props = {
  name: string
  onNameChange: (value: string) => void
  padRef: React.RefObject<CheckInSignaturePadHandle | null>
  onInkChange: (hasInk: boolean) => void
  /** What the signature covers; ink drawn under other content is dropped. */
  inkBasis: string
}

/** The customer's optional signature under an addendum: acknowledgement, name and drawing. */
export function CheckInAddendumSignature({ name, onNameChange, padRef, onInkChange, inkBasis }: Props) {
  const { t } = useTranslation('workshop')
  const { canvasRef, clearCanvas, startStroke, continueStroke, endStroke } = useSignatureCanvas({
    readOnly: false,
    padRef,
    onInkChange,
    inkBasis,
  })
  return (
    <div className="space-y-3">
      <p className="text-sm">{t('checkIn.addendum.acknowledgement')}</p>
      <div className="space-y-1.5">
        <Label htmlFor="check-in-addendum-name" className={REQUIRED_LABEL_CLASS}>
          {t('checkIn.addendum.name')}
        </Label>
        <Input
          id="check-in-addendum-name"
          className="min-h-11"
          aria-required
          maxLength={200}
          autoComplete="off"
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label className={REQUIRED_LABEL_CLASS}>{t('checkIn.addendum.signature')}</Label>
          <Button data-action-exempt="ui-state" type="button" variant="outline" className="min-h-11" onClick={clearCanvas}>
            {t('checkIn.addendum.clear')}
          </Button>
        </div>
        <canvas
          ref={canvasRef}
          className="theme-light h-40 w-full touch-none rounded-md border border-muted bg-card"
          aria-label={t('checkIn.addendum.signature')}
          data-testid="check-in-addendum-canvas"
          onPointerDown={startStroke}
          onPointerMove={continueStroke}
          onPointerUp={endStroke}
          onPointerLeave={endStroke}
          onPointerCancel={endStroke}
        />
      </div>
    </div>
  )
}
