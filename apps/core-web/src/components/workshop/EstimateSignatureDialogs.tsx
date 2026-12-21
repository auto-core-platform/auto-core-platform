import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import QRCode from 'qrcode'
import { toast } from 'sonner'

import { fetchSigningLink, useSignatureEvidence, type SignatureOptions } from '@/api/estimate-signature'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { formatDateTime } from '@/lib/format'
import { describeSignatureError } from '@/features/workshop/estimate-signature-view'

const TABLET_REASON_ID = 'estimate-signature-tablet-reason'

/** The first usable tablet: the site default when it is active, else the first active one. */
export function preselectedTablet(options: SignatureOptions | null): string | null {
  const active = (options?.tablets ?? []).filter((tablet) => tablet.active)
  const preferred = active.find((tablet) => tablet.id === options?.defaultClientId)
  return (preferred ?? active[0])?.id ?? null
}

export function SignatureTabletDialog({
  open,
  options,
  busy,
  onSend,
  onClose,
}: {
  open: boolean
  options: SignatureOptions | null
  busy: boolean
  onSend: (clientId: string) => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <TabletDialogBody options={options} busy={busy} onSend={onSend} onClose={onClose} />}
    </Dialog>
  )
}

/** One tablet as a radio row (44 px high); an inactive tablet cannot be chosen. */
export function TabletRadioRow({
  tablet,
  name,
  checked,
  disabled,
  onChange,
}: {
  tablet: SignatureOptions['tablets'][number]
  name: string
  checked: boolean
  disabled: boolean
  onChange: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <label className='flex min-h-11 items-center gap-3 rounded border px-3 text-sm has-[:disabled]:opacity-60'>
      <input type='radio' name={name} className='size-4' checked={checked} disabled={disabled || !tablet.active} onChange={onChange} />
      <span className='min-w-0 flex-1 break-words'>{tablet.name}</span>
      <span className='text-xs text-muted-foreground'>
        {tablet.active ? t('estimateSignature.tablet.active') : t('estimateSignature.tablet.inactive')}
      </span>
    </label>
  )
}

function TabletDialogBody({
  options,
  busy,
  onSend,
  onClose,
}: {
  options: SignatureOptions | null
  busy: boolean
  onSend: (clientId: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const [chosen, setChosen] = useState<string | null>(() => preselectedTablet(options))
  const tablets = options?.tablets ?? []
  const reason = chosen ? undefined : t('estimateSignature.tablet.noneChosen')
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t('estimateSignature.tablet.title')}</DialogTitle>
        <DialogDescription className='sr-only'>{t('estimateSignature.tablet.title')}</DialogDescription>
      </DialogHeader>
      <fieldset className='space-y-1' data-testid='signature-tablet-list'>
        <legend className='sr-only'>{t('estimateSignature.tablet.legend')}</legend>
        {tablets.map((tablet) => (
          <TabletRadioRow
            key={tablet.id}
            tablet={tablet}
            name='signature-tablet'
            checked={chosen === tablet.id}
            disabled={busy}
            onChange={() => setChosen(tablet.id)}
          />
        ))}
      </fieldset>
      <DialogFooter className='sm:flex-wrap sm:space-x-0 sm:gap-2'>
        <Button variant='outline' className='min-h-11' onClick={onClose} disabled={busy}>
          {t('estimateSignature.cancel')}
        </Button>
        <Button
          className='min-h-11'
          disabled={busy || !chosen}
          aria-describedby={disabledReasonDescribedBy(TABLET_REASON_ID, reason)}
          onClick={() => chosen && onSend(chosen)}
        >
          {t('estimateSignature.tablet.send')}
        </Button>
      </DialogFooter>
      <DisabledReason id={TABLET_REASON_ID} reason={reason} className='text-right' />
    </DialogContent>
  )
}

function SigningLinkQr({ value }: { value: string }) {
  const { t } = useTranslation('workshop')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvasRef.current) {
      void QRCode.toCanvas(canvasRef.current, value, { width: 192, margin: 1, errorCorrectionLevel: 'M' })
    }
  }, [value])
  return <canvas ref={canvasRef} className='rounded border bg-card p-1' aria-label={t('estimateSignature.link.qrLabel')} />
}

/**
 * "Link anzeigen": the signing link is fetched when the dialog opens and lives only in this component's state.
 * Closing the dialog unmounts the body, so nothing keeps the link; it is never cached or logged.
 */
export function SigningLinkDialog({ requestId, onClose }: { requestId: string | null; onClose: () => void }) {
  return (
    <Dialog open={requestId !== null} onOpenChange={(next) => !next && onClose()}>
      {requestId && <SigningLinkBody key={requestId} requestId={requestId} onClose={onClose} />}
    </Dialog>
  )
}

function useSigningLink(requestId: string) {
  const { t } = useTranslation('workshop')
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null })
  useEffect(() => {
    let active = true
    fetchSigningLink(requestId).then(
      (url) => active && setState({ url, error: null }),
      (error: unknown) => active && setState({ url: null, error: describeSignatureError(error, t) }),
    )
    return () => {
      active = false
    }
  }, [requestId, t])
  return state
}

function SigningLinkBody({ requestId, onClose }: { requestId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const { url, error } = useSigningLink(requestId)
  const copy = () => {
    if (!url) return
    navigator.clipboard.writeText(url).then(
      () => toast.success(t('estimateSignature.link.copied')),
      () => toast.error(t('estimateSignature.errors.generic')),
    )
  }
  return (
    <DialogContent>
      <DialogHeader>
        <div className='flex items-center gap-2'>
          <DialogTitle>{t('estimateSignature.link.title')}</DialogTitle>
          <InfoHint label={t('estimateSignature.link.hintLabel')}>{t('estimateSignature.link.infoText')}</InfoHint>
        </div>
        <DialogDescription className='sr-only'>{t('estimateSignature.link.title')}</DialogDescription>
      </DialogHeader>
      {error && (
        <Alert variant='destructive'>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!url && !error && <p className='text-sm text-muted-foreground'>{t('estimateSignature.link.loading')}</p>}
      {url && (
        <div className='flex min-w-0 flex-col items-center gap-3'>
          <SigningLinkQr value={url} />
          <p className='w-full break-all rounded border bg-muted p-2 text-xs' data-testid='signing-link-text'>
            {url}
          </p>
        </div>
      )}
      <DialogFooter className='sm:flex-wrap sm:space-x-0 sm:gap-2'>
        <Button variant='outline' className='min-h-11' onClick={copy} disabled={!url}>
          {t('estimateSignature.link.copy')}
        </Button>
        <Button className='min-h-11' onClick={onClose}>
          {t('estimateSignature.link.close')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

function EvidenceRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className='flex min-w-0 flex-col gap-0.5 sm:flex-row sm:gap-2'>
      <dt className='shrink-0 text-muted-foreground sm:w-40'>{label}</dt>
      <dd className='min-w-0 break-all font-medium'>{value || '—'}</dd>
    </div>
  )
}

/** "Nachweis": times, device, place and hashes of the signature. Read only while the dialog is open. */
export function SignatureEvidenceDialog({ requestId, onClose }: { requestId: string | null; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const query = useSignatureEvidence(requestId)
  const evidence = query.data?.evidence
  const time = (value: string | null | undefined) => (value ? formatDateTime(value) : null)
  return (
    <Dialog open={requestId !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('estimateSignature.evidence.title')}</DialogTitle>
          <DialogDescription className='sr-only'>{t('estimateSignature.evidence.title')}</DialogDescription>
        </DialogHeader>
        {query.isLoading && <p className='text-sm text-muted-foreground'>{t('estimateSignature.link.loading')}</p>}
        {query.isError && (
          <Alert variant='destructive'>
            <AlertDescription>{describeSignatureError(query.error, t)}</AlertDescription>
          </Alert>
        )}
        {evidence && (
          <dl className='space-y-2 text-sm' data-testid='signature-evidence'>
            <EvidenceRow label={t('estimateSignature.evidence.signedAt')} value={time(evidence.signedAt)} />
            <EvidenceRow label={t('estimateSignature.evidence.deviceTime')} value={time(evidence.signingClientTime)} />
            <EvidenceRow label={t('estimateSignature.evidence.timeZone')} value={evidence.signingClientTimeZone} />
            <EvidenceRow label={t('estimateSignature.evidence.signee')} value={evidence.signeeName} />
            <EvidenceRow label={t('estimateSignature.evidence.email')} value={evidence.signeeEmail} />
            <EvidenceRow label={t('estimateSignature.evidence.device')} value={evidence.signingClientName} />
            <EvidenceRow label={t('estimateSignature.evidence.location')} value={evidence.signingLocation} />
            <EvidenceRow label={t('estimateSignature.evidence.documentHash')} value={evidence.documentSha256} />
            <EvidenceRow label={t('estimateSignature.evidence.signedHash')} value={evidence.signedPdfSha256} />
            <EvidenceRow label={t('estimateSignature.evidence.evidenceHash')} value={evidence.evidenceSha256} />
          </dl>
        )}
        <DialogFooter>
          <Button className='min-h-11' onClick={onClose}>
            {t('estimateSignature.link.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
