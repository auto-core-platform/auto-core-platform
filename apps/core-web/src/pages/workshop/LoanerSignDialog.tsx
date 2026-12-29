import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useLoanerProtocol, useSignLoanerProtocol, type LoanerProtocol, type LoanerProtocolPhase } from '@/api/loaner-protocol'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { CheckInSignaturePad, type CheckInSignaturePadHandle } from '@/features/workshop/check-in/CheckInSignaturePad'
import { blobToDataUrl } from '@/lib/blob-to-data-url'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { LoanerDeductibleBox, LoanerTermsText } from './loaner-terms-summary'

function DeductibleAck({
  cents,
  checked,
  onChange,
}: {
  cents: number
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex items-start gap-3'>
      <Checkbox
        id='loaner-deductible-ack'
        className='mt-1 min-h-11 min-w-11'
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        aria-label={t('loanerProtocol.acknowledgeAria')}
        aria-required
      />
      <Label htmlFor='loaner-deductible-ack' className='text-sm leading-snug'>
        {t('loanerProtocol.acknowledge', { amount: formatCurrency(cents / 100) })} *
      </Label>
    </div>
  )
}

/** What the signer reads before a hand-over signature: deductible and terms. */
function HandoverTerms({ terms }: { terms: LoanerProtocol['terms'] }) {
  if (!terms) return null
  return (
    <>
      <LoanerDeductibleBox terms={terms} />
      <div className='max-h-48 overflow-y-auto rounded-md border border-border p-3'>
        <LoanerTermsText terms={terms} />
      </div>
    </>
  )
}

/** First thing still missing, as the line under the disabled save button. */
function missingReason(name: string, needsAck: boolean, hasInk: boolean): 'missingName' | 'missingAck' | 'missingInk' | null {
  if (!name.trim()) return 'missingName'
  if (needsAck) return 'missingAck'
  return hasInk ? null : 'missingInk'
}

/** Signs the hand-over or return protocol on the device (AUT-3992); paper stays possible. */
export function LoanerSignDialog({
  bookingId,
  phase,
  signerName,
  onClose,
}: {
  bookingId: string
  phase: LoanerProtocolPhase
  signerName: string
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const { data } = useLoanerProtocol(bookingId)
  const sign = useSignLoanerProtocol(bookingId)
  const padRef = useRef<CheckInSignaturePadHandle | null>(null)
  const [name, setName] = useState(signerName)
  const [hasInk, setHasInk] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const deductible = phase === 'HANDOVER' ? (data?.terms?.deductibleCents ?? 0) : 0
  const missing = missingReason(name, deductible > 0 && !acknowledged, hasInk)
  const reason = missing ? t(`loanerProtocol.${missing}`) : null

  async function save() {
    const blob = await padRef.current?.toPngBlob()
    if (!blob) return
    try {
      await sign.mutateAsync({
        phase,
        signedByName: name.trim(),
        signature: await blobToDataUrl(blob),
        deductibleAcknowledged: deductible > 0 ? acknowledged : undefined,
      })
      toast.success(t('loanerProtocol.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loanerProtocol.signFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] max-w-lg overflow-y-auto'>
        <DialogHeader>
          <DialogTitle>{t(`loanerProtocol.signTitle.${phase}`)}</DialogTitle>
        </DialogHeader>
        {phase === 'HANDOVER' ? <HandoverTerms terms={data?.terms ?? null} /> : null}
        <CheckInSignaturePad
          readOnly={false}
          signedByName={name}
          onSignedByNameChange={setName}
          acknowledged={acknowledged}
          onAcknowledgedChange={setAcknowledged}
          padRef={padRef}
          onInkChange={setHasInk}
          intro={
            deductible > 0 ? (
              <DeductibleAck cents={deductible} checked={acknowledged} onChange={setAcknowledged} />
            ) : (
              <></>
            )
          }
        />
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='min-h-11' onClick={onClose}>
            {t('loanerProtocol.onPaper')}
          </Button>
          <div className='flex flex-col gap-1 sm:items-end'>
            <Button
              className='min-h-11'
              onClick={() => void save()}
              disabled={Boolean(reason) || sign.isPending}
              aria-describedby={disabledReasonDescribedBy('loaner-sign-reason', reason)}
            >
              {t('loanerProtocol.save')}
            </Button>
            <DisabledReason id='loaner-sign-reason' reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
