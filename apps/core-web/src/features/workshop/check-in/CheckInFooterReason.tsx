import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { CheckInPhotoBlock } from './check-in-review-photos'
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
  photoBlock: CheckInPhotoBlock | null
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
    photoBlock: input.photoBlock,
  })
  const completeBlocked = missingFields.length > 0 || input.photoBlock !== null
  return { missingFields, nextBlockedByChecklist, reason, completeBlocked }
}

function reasonText(t: TFunction<'workshop'>, reason: CheckInFooterReason): string {
  switch (reason.kind) {
    case 'next':
      return t('checkIn.actions.nextBlockedChecklist', { count: reason.count })
    case 'photosWaiting':
      return t('checkIn.complete.photosWaiting', { count: reason.count })
    case 'photosUnavailable':
      return t('checkIn.complete.photosUnavailable')
    case 'complete':
      return t('checkIn.complete.missing', {
        fields: reason.fields.map((field) => t(`checkIn.complete.fields.${field}`)).join(', '),
      })
  }
}

/** The visible reason line directly under the footer buttons. */
export function CheckInFooterReasonLine({ reason }: { reason: CheckInFooterReason | null }) {
  const { t } = useTranslation('workshop')
  if (!reason) return null
  const text = reasonText(t, reason)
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
