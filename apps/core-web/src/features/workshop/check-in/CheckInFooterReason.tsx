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
}

/** What still blocks "Weiter" / "Annahme abschließen". */
export function checkInCompletionGate(input: GateInput) {
  const missingFields = checkInMissingFields(input)
  const nextBlockedByChecklist =
    input.step === 'vehicle' && !input.readOnly && input.requiredChecksOpen > 0
  const reason = checkInFooterReason({
    nextBlockedByChecklist,
    requiredChecksOpen: input.requiredChecksOpen,
    reviewing: input.step === 'review' && !input.readOnly,
    missingFields,
    online: input.online,
  })
  return { missingFields, nextBlockedByChecklist, reason }
}

/** The visible reason line directly under the footer buttons. */
export function CheckInFooterReasonLine({ reason }: { reason: CheckInFooterReason | null }) {
  const { t } = useTranslation('workshop')
  if (!reason) return null
  const text =
    reason.kind === 'offline'
      ? t('checkIn.complete.offline')
      : reason.kind === 'next'
        ? t('checkIn.actions.nextBlockedChecklist', { count: reason.count })
        : t('checkIn.complete.missing', {
            fields: reason.fields.map((field) => t(`checkIn.complete.fields.${field}`)).join(', '),
          })
  return (
    <p
      id="check-in-footer-reason"
      className="text-right text-sm text-destructive"
      data-testid="check-in-footer-reason"
    >
      {text}
    </p>
  )
}
