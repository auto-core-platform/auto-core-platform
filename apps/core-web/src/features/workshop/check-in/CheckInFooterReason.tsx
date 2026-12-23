import { useTranslation } from 'react-i18next'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { checkInFooterReason, checkInMissingFields, type CheckInFooterReason } from './check-in-complete-blocker'

type GateInput = {
  draft: CheckInDraftSnapshot
  requiredChecksOpen: number
  acknowledged: boolean
  signedByName: string
  hasSignature: boolean
  step: 'vehicle' | 'condition' | 'review'
  readOnly: boolean
  online: boolean
  odometerPending: boolean
}

/** What still blocks "Weiter" / "Annahme abschließen". */
export function checkInCompletionGate(input: GateInput) {
  const missingFields = checkInMissingFields(input)
  const onEditableVehicleStep = input.step === 'vehicle' && !input.readOnly
  const nextBlockedByChecklist = onEditableVehicleStep && input.requiredChecksOpen > 0
  const odometerPending = onEditableVehicleStep && input.odometerPending
  const reason = checkInFooterReason({
    nextBlockedByChecklist,
    odometerPending,
    requiredChecksOpen: input.requiredChecksOpen,
    reviewing: input.step === 'review' && !input.readOnly,
    missingFields,
    online: input.online,
  })
  return { missingFields, nextBlocked: nextBlockedByChecklist || odometerPending, reason }
}

/** The visible reason line directly under the footer buttons. */
export function CheckInFooterReasonLine({ reason }: { reason: CheckInFooterReason | null }) {
  const { t } = useTranslation('workshop')
  if (!reason) return null
  const text = () => {
    if (reason.kind === 'offline') return t('checkIn.complete.offline')
    if (reason.kind === 'odometer') return t('checkIn.odometer.nextBlocked')
    if (reason.kind === 'next') return t('checkIn.actions.nextBlockedChecklist', { count: reason.count })
    return t('checkIn.complete.missing', {
      fields: reason.fields.map((field) => t(`checkIn.complete.fields.${field}`)).join(', '),
    })
  }
  return (
    <p
      id="check-in-footer-reason"
      className="text-right text-sm text-destructive"
      data-testid="check-in-footer-reason"
    >
      {text()}
    </p>
  )
}
