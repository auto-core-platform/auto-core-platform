import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { InfoHint } from '@/components/ui/info-hint'
import type { SignatureInk } from './signature-ink'
import { useSignatureCanvas } from './useSignatureCanvas'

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
  /** Reports whether the pad currently holds ink, so the caller can enable its primary action. */
  onInkChange?: (hasInk: boolean) => void
  /** Check-in only: marks the fields as required and shows each missing one inline. */
  missing?: { acknowledged: boolean; name: boolean; signature: boolean }
  /** Receipt use: replaces the check-in title, notice and acknowledgement checkbox. */
  intro?: React.ReactNode
  /** Check-in only: strokes kept by the flow, and the entries they were signed against. */
  inkRef?: React.RefObject<SignatureInk>
  inkBasis?: string
}

function RequiredMark() {
  return (
    <span className="text-destructive" aria-hidden="true">
      {' *'}
    </span>
  )
}

function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-sm text-destructive" data-testid={id}>
      {children}
    </p>
  )
}

function SignedByNameField({
  readOnly,
  value,
  onChange,
  missing,
}: {
  readOnly: boolean
  value: string
  onChange: (value: string) => void
  missing: Props['missing']
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className="mt-4 space-y-2">
      <Label htmlFor="check-in-signed-by-name">
        {t('checkIn.review.signedByName')}
        {missing && <RequiredMark />}
      </Label>
      <Input
        id="check-in-signed-by-name"
        className="min-h-11"
        value={value}
        disabled={readOnly}
        maxLength={200}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="name"
        data-testid="check-in-signed-by-name"
        aria-required={missing ? true : undefined}
        aria-invalid={missing?.name ? true : undefined}
        aria-describedby={missing?.name ? 'check-in-name-error' : undefined}
      />
      {missing?.name && <FieldError id="check-in-name-error">{t('checkIn.review.errors.name')}</FieldError>}
    </div>
  )
}

function SignatureHint({ missing }: { missing: boolean }) {
  const { t } = useTranslation('workshop')
  return missing ? <FieldError id="check-in-signature-error">{t('checkIn.review.errors.signature')}</FieldError> : null
}

function CheckInIntro(props: Pick<Props, 'readOnly' | 'acknowledged' | 'onAcknowledgedChange' | 'missing'>) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <div className="flex items-center gap-2">
        <h3 className="text-lg font-medium">{t('checkIn.review.signatureTitle')}</h3>
        <InfoHint label={t('checkIn.review.signatureLegalInfoAria')} data-testid="check-in-signature-legal-info">
          <span className="block">{t('checkIn.review.signatureSimpleEsignNotice')}</span>
        </InfoHint>
      </div>
      <CheckInAcknowledgement {...props} />
    </>
  )
}

function CheckInAcknowledgement({
  readOnly,
  acknowledged,
  onAcknowledgedChange,
  missing,
}: Pick<Props, 'readOnly' | 'acknowledged' | 'onAcknowledgedChange' | 'missing'>) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <div className="mt-4 flex items-start gap-3">
        <Checkbox
          id="check-in-acknowledged"
          className="mt-1 min-h-11 min-w-11"
          checked={acknowledged}
          disabled={readOnly}
          onCheckedChange={(value) => onAcknowledgedChange(value === true)}
          aria-label={t('checkIn.review.signatureAcknowledgementAria')}
          aria-required={missing ? true : undefined}
          aria-invalid={missing?.acknowledged ? true : undefined}
        />
        <Label htmlFor="check-in-acknowledged" className="text-sm leading-snug">
          {t('checkIn.review.signatureAcknowledgementLabel')}
          {missing && <RequiredMark />}
        </Label>
      </div>
      {missing?.acknowledged && (
        <FieldError id="check-in-acknowledged-error">{t('checkIn.review.errors.acknowledged')}</FieldError>
      )}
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
  onInkChange,
  missing,
  intro,
  inkRef,
  inkBasis,
}: Props) {
  const { t } = useTranslation('workshop')
  const { canvasRef, clearCanvas, startStroke, continueStroke, endStroke } = useSignatureCanvas({
    readOnly,
    padRef,
    onInkChange,
    onSignatureCanvasClear,
    inkRef,
    inkBasis,
  })

  return (
    <section
      className="rounded-lg border border-muted bg-background p-4"
      data-testid="check-in-signature-slot"
      aria-label={t('checkIn.review.signatureSectionAria')}
    >
      {intro ?? (
        <CheckInIntro readOnly={readOnly} acknowledged={acknowledged} onAcknowledgedChange={onAcknowledgedChange} missing={missing} />
      )}

      <SignedByNameField
        readOnly={readOnly}
        value={signedByName}
        onChange={onSignedByNameChange}
        missing={missing}
      />

      <div className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>
            {t('checkIn.review.signatureDrawLabel')}
            {missing && <RequiredMark />}
          </Label>
          {!readOnly && (
            <Button
              data-action-exempt="ui-state"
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
        {readOnly && signaturePreviewUrl ? (
          <img
            src={signaturePreviewUrl}
            alt={t('checkIn.review.signatureImageAlt')}
            className="theme-light h-40 w-full rounded-md border border-muted bg-card object-contain"
          />
        ) : (
          <canvas
            ref={canvasRef}
            className="theme-light h-40 w-full touch-none rounded-md border border-muted bg-card"
            aria-label={t('checkIn.review.signatureCanvasAria')}
            data-testid="check-in-signature-canvas"
            aria-invalid={missing?.signature ? true : undefined}
            aria-describedby={missing?.signature ? 'check-in-signature-error' : undefined}
            onPointerDown={startStroke}
            onPointerMove={continueStroke}
            onPointerUp={endStroke}
            onPointerLeave={endStroke}
            onPointerCancel={endStroke}
          />
        )}
        <SignatureHint missing={missing?.signature === true} />
      </div>
    </section>
  )
}
