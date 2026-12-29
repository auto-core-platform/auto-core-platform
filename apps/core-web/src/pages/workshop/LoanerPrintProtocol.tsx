import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { LoanerProtocol, LoanerProtocolPhase } from '@/api/loaner-protocol'
import { getLoanerBookingCustomerLabel, type LoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { can } from '@/access/access'
import { createLoanerProtocolPdfActions } from '@/features/actions/loaner-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import { LoanerPrintSignature } from './loaner-print-sections'
import { LoanerSignDialog } from './LoanerSignDialog'
import { LoanerDeductibleBox } from './loaner-terms-summary'

const SIGN_PARAM = 'sign'

export function LoanerPrintDeductible({ protocol }: { protocol: LoanerProtocol | undefined }) {
  return <LoanerDeductibleBox terms={protocol?.terms ?? null} />
}

/** On paper the deductible gets its own box to tick before the signature line. */
function PaperDeductibleTick({ cents }: { cents: number | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!cents) return null
  return (
    <p className='flex items-start gap-2 text-sm font-medium' data-testid='loaner-paper-deductible'>
      <span aria-hidden className='mt-0.5 inline-block h-4 w-4 shrink-0 border-2 border-foreground' />
      {t('loanerProtocol.acknowledge', { amount: formatCurrency(cents / 100) })}
    </p>
  )
}

/** Signature of one phase: paper lines, "sign now", or who signed with the stored PDF. */
export function LoanerPrintSignatureArea({
  booking,
  protocol,
  phase,
}: {
  booking: LoanerBooking
  protocol: LoanerProtocol | undefined
  phase: LoanerProtocolPhase
}) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const actions = useMemo(() => createLoanerProtocolPdfActions(t), [t])
  const signature = protocol?.signatures.find((row) => row.phase === phase)
  const signable = phase === 'RETURN' ? booking.status === 'RETURNED' : ['HANDED_OVER', 'RETURNED'].includes(booking.status)
  const label = t(phase === 'HANDOVER' ? 'loanerPrint.signatureHandover' : 'loanerPrint.signatureReturn')

  if (signature) {
    const record = { id: booking.id, signedPhases: [phase] }
    const pdf = actions.find((action) => action.id.toUpperCase().endsWith(phase))
    return (
      <div className='mt-8 space-y-2 border-t border-dashed border-border pt-4' data-testid={`loaner-signed-${phase}`}>
        <p className='text-sm'>
          {t('loanerProtocol.signedBy', { name: signature.signedByName, date: formatDateTime(signature.signedAt) })}
        </p>
        {pdf ? (
          <div className='print:hidden'>
            <RegistryActionButton action={pdf} record={record} runContext={{}} access={access} variant='outline' className='min-h-11' />
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <>
      {phase === 'HANDOVER' ? <PaperDeductibleTick cents={protocol?.terms?.deductibleCents} /> : null}
      <LoanerPrintSignature label={label} />
      {signable && protocol && can(access, 'loaner.booking.hand_over') ? (
        <Button asChild className='min-h-11 print:hidden'>
          <Link to={`?${SIGN_PARAM}=${phase}`}>{t(`loanerProtocol.signButton.${phase}`)}</Link>
        </Button>
      ) : null}
    </>
  )
}

/** The sign dialog of the protocol page, open while the link's `?sign=` names an unsigned phase. */
export function LoanerPrintSignDialog({ booking, protocol }: { booking: LoanerBooking; protocol: LoanerProtocol | undefined }) {
  const [params, setParams] = useSearchParams()
  const phase = params.get(SIGN_PARAM)
  if (phase !== 'HANDOVER' && phase !== 'RETURN') return null
  if (!protocol || protocol.signatures.some((row) => row.phase === phase)) return null
  return (
    <LoanerSignDialog
      bookingId={booking.id}
      phase={phase}
      signerName={getLoanerBookingCustomerLabel(booking)}
      onClose={() => setParams({}, { replace: true })}
    />
  )
}

/** The legal deadline for a damage claim, shown with the damages of the return. */
export function LoanerClaimDeadline({ booking }: { booking: Pick<LoanerBooking, 'damageClaimDueOn' | 'damageClaimRule'> }) {
  const { t } = useTranslation('workshop')
  if (!booking.damageClaimDueOn || !booking.damageClaimRule) return null
  return (
    <p className='text-sm font-medium text-destructive' data-testid='loaner-claim-deadline'>
      {t(`loanerProtocol.claim.${booking.damageClaimRule}`, { date: formatDate(booking.damageClaimDueOn) })}
    </p>
  )
}
