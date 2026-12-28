import { useTranslation } from 'react-i18next'
import { createRetryCheckInUploadsAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import type { CheckInDraftSnapshot } from './check-in-draft'
import type { UploadRefusal } from './check-in-offline-photo-queue'
import type { CheckInPhotoBlock } from './check-in-review-photos'
import {
  checkInFooterReason,
  checkInMissingFields,
  type CheckInAbsenceInput,
  type CheckInFooterReason,
} from './check-in-complete-blocker'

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
  photoBlock: CheckInPhotoBlock | null
  uploadRefusal?: UploadRefusal | null
  absence?: CheckInAbsenceInput
}

/** What still blocks "Weiter" / "Annahme abschließen". */
export function checkInCompletionGate(input: GateInput) {
  const missingFields = checkInMissingFields(input)
  const onEditableVehicleStep = input.step === 'vehicle' && !input.readOnly
  const nextBlockedByChecklist = onEditableVehicleStep && input.requiredChecksOpen > 0
  const odometerPending = onEditableVehicleStep && input.odometerPending
  const reviewing = input.step === 'review' && !input.readOnly
  const reason = checkInFooterReason({
    nextBlockedByChecklist,
    odometerPending,
    requiredChecksOpen: input.requiredChecksOpen,
    reviewing,
    missingFields,
    online: input.online,
    photoBlock: input.photoBlock,
  })
  // Shown from the start, next to other reasons: a photo that arrives after signing drops the signature. It does not
  // block by itself, because a photo that gave up may stay out of the record.
  const showsRefusal = reviewing && input.online
  const uploadRefusal = showsRefusal ? (input.uploadRefusal ?? null) : null
  return { missingFields, nextBlocked: nextBlockedByChecklist || odometerPending, reason, uploadRefusal }
}

const REASON_ID = 'check-in-footer-reason'
const REFUSAL_ID = 'check-in-upload-refusal'

/** The lines that describe the button above them. */
export function checkInFooterDescription(reason: CheckInFooterReason | null, uploadRefusal: UploadRefusal | null) {
  return [uploadRefusal && REFUSAL_ID, reason && REASON_ID].filter(Boolean).join(' ') || undefined
}

function ReasonText({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="text-right text-sm text-destructive" data-testid={id}>
      {children}
    </p>
  )
}

/** The visible reason lines directly under the footer buttons. */
export function CheckInFooterReasonLine({
  reason,
  uploadRefusal,
  orderId,
  onRetryUploads,
}: {
  reason: CheckInFooterReason | null
  uploadRefusal: UploadRefusal | null
  orderId: string
  onRetryUploads: () => void
}) {
  return (
    <>
      {uploadRefusal && <UploadRefusalLine uploadRefusal={uploadRefusal} orderId={orderId} onRetryUploads={onRetryUploads} />}
      {reason && <ReasonLine reason={reason} />}
    </>
  )
}

function UploadRefusalLine({
  uploadRefusal,
  orderId,
  onRetryUploads,
}: {
  uploadRefusal: UploadRefusal
  orderId: string
  onRetryUploads: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <ReasonText id={REFUSAL_ID}>
        {uploadRefusal === 401 ? t('checkIn.complete.uploadsRefused401') : t('checkIn.complete.uploadsRefused403')}
      </ReasonText>
      <CheckInRegistryButton
        createAction={createRetryCheckInUploadsAction}
        recordId={orderId}
        enabled
        onRun={onRetryUploads}
        variant="outline"
        showIcon={false}
        className="min-h-11"
        data-testid="check-in-footer-retry-uploads"
      />
    </>
  )
}

function ReasonLine({ reason }: { reason: CheckInFooterReason }) {
  const { t } = useTranslation('workshop')
  const text = () => {
    if (reason.kind === 'offline') return t('checkIn.complete.offline')
    if (reason.kind === 'odometer') return t('checkIn.odometer.nextBlocked')
    if (reason.kind === 'next') return t('checkIn.actions.nextBlockedChecklist', { count: reason.count })
    if (reason.kind === 'photosWaiting') return t('checkIn.complete.photosWaiting', { count: reason.count })
    if (reason.kind === 'photosUnavailable') return t('checkIn.complete.photosUnavailable')
    return t('checkIn.complete.missing', {
      fields: reason.fields.map((field) => t(`checkIn.complete.fields.${field}`)).join(', '),
    })
  }
  return <ReasonText id={REASON_ID}>{text()}</ReasonText>
}
