import { useTranslation } from 'react-i18next'
import { formatDateTime, formatOdometerKm, formatPercent } from '@/lib/format'
import type {
  WorkshopCheckIn,
  WorkshopCheckInMedia,
} from '@/api/workshop-check-in'
import { CheckInChecklistSummary } from './CheckInChecklistSummary'
import { CheckInSignatureSlot } from './CheckInSignatureSlot'
import { CheckInAbsentChoice, CheckInAbsentRecord } from './CheckInAbsentChoice'
import type { CheckInAbsence } from './useCheckInAbsence'
import type { CheckInSignaturePadHandle } from './CheckInSignaturePad'
import type { CheckInDraftSnapshot } from './check-in-draft'
import type { SignatureInk } from './signature-ink'
import type { CheckInMissingField } from './check-in-complete-blocker'
import type { CheckInTyreSeason, CheckInZoneId } from './check-in-zones'
import { CheckInReviewMediaAlert, CheckInReviewThumbnails, type CheckInReviewPhotoSources } from './CheckInReviewPhotos'
import { unassignedPhotoIds, type CheckInPendingPhotos } from './check-in-review-photos'
import type { ComponentProps, RefObject } from 'react'

type Props = {
  orderId: string
  orderNumber: string
  vehicleLabel: string
  draft: CheckInDraftSnapshot
  record: WorkshopCheckIn
  readOnly: boolean
  signedByName: string
  onSignedByNameChange: (value: string) => void
  acknowledged: boolean
  onAcknowledgedChange: (value: boolean) => void
  signaturePadRef: RefObject<CheckInSignaturePadHandle | null>
  signaturePreviewUrl?: string | null
  media: WorkshopCheckInMedia[]
  localPreviewUrls: Record<string, string>
  onInkChange?: (hasInk: boolean) => void
  missing: CheckInMissingField[]
  pendingPhotos?: CheckInPendingPhotos
  mediaUnavailable?: boolean
  onReloadMedia?: () => void
  signatureInkRef: RefObject<SignatureInk>
  signatureBasis: string
  absence: CheckInAbsence
}

function VehicleFacts({ draft }: { draft: CheckInDraftSnapshot }) {
  const { t } = useTranslation('workshop')
  return (
    <dl className="mt-4 grid gap-3 sm:grid-cols-2">
      <div>
        <dt className="text-sm text-muted-foreground">{t('checkIn.fields.odometer')}</dt>
        <dd className="text-base font-medium">{draft.odometer_unreadable ? t('checkIn.fields.unreadable') : formatOdometerKm(draft.odometer)}</dd>
      </div>
      <div>
        <dt className="text-sm text-muted-foreground">{t('checkIn.fields.fuelLevel')}</dt>
        <dd className="text-base font-medium">
          {draft.fuel_level_unreadable ? t('checkIn.fields.unreadable') : formatPercent(draft.fuel_level)}
        </dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-sm text-muted-foreground">{t('checkIn.fields.itemsLeft')}</dt>
        <dd className="text-base">{draft.items_left || t('checkIn.review.none')}</dd>
      </div>
      <div>
        <dt className="text-sm text-muted-foreground">{t('checkIn.fields.keyCount')}</dt>
        <dd className="text-base">{draft.key_count}</dd>
      </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('checkIn.fields.keyTag')}</dt>
          <dd className="text-base">{draft.key_tag || t('checkIn.review.none')}</dd>
        </div>
      <div>
        <dt className="text-sm text-muted-foreground">{t('checkIn.fields.warningLights')}</dt>
        <dd className="text-base">
          {draft.warning_lights.length > 0
            ? draft.warning_lights.join(', ')
            : t('checkIn.review.none')}
        </dd>
      </div>
    </dl>
  )
}

function ConditionFacts({ draft }: { draft: CheckInDraftSnapshot }) {
  const { t } = useTranslation('workshop')
  const { tyre_season, exterior_notes, interior_notes } = draft.condition
  const notes = [
    { label: t('checkIn.fields.exteriorNotes'), value: exterior_notes },
    { label: t('checkIn.fields.interiorNotes'), value: interior_notes },
  ].filter((note) => note.value)
  return (
    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
      <div>
        <dt className="text-sm text-muted-foreground">{t('checkIn.fields.tyreSeason')}</dt>
        <dd className="text-base">{t(`checkIn.tyreSeason.${tyre_season as CheckInTyreSeason}`)}</dd>
      </div>
      {notes.map((note) => (
        <div key={note.label} className="sm:col-span-2">
          <dt className="text-sm text-muted-foreground">{note.label}</dt>
          <dd className="whitespace-pre-wrap text-base">{note.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function DamageList({ draft, ...photos }: CheckInReviewPhotoSources & { draft: CheckInDraftSnapshot }) {
  const { t } = useTranslation('workshop')
  if (draft.damage_markers.length === 0) {
    return <p className="mt-4 text-base font-medium">{t('checkIn.review.noDamage')}</p>
  }
  return (
    <ul className="mt-4 space-y-3 text-sm" aria-label={t('checkIn.damageListAria')}>
      {draft.damage_markers.map((marker) => (
        <li key={marker.id} className="space-y-1">
          <div>
            {t(`checkIn.zones.${marker.zone_id as CheckInZoneId}`)} —{' '}
            {t(`checkIn.damageTypes.${marker.type}`)}
            {marker.note ? ` — ${marker.note}` : ''}
          </div>
          {marker.media_ids.length > 0 && (
            <CheckInReviewThumbnails {...photos} ids={marker.media_ids} label={t('checkIn.review.markerPhotosAria')} />
          )}
        </li>
      ))}
    </ul>
  )
}

function UnassignedPhotos({ draft, ...photos }: CheckInReviewPhotoSources & { draft: CheckInDraftSnapshot }) {
  const { t } = useTranslation('workshop')
  const ids = unassignedPhotoIds(photos.media, photos.pending, draft.damage_markers)
  if (ids.length === 0) return null
  return (
    <div className="mt-4 space-y-2">
      <h3 className="text-base font-semibold">{t('checkIn.steps.condition.photosTitle')}</h3>
      <CheckInReviewThumbnails {...photos} ids={ids} label={t('checkIn.review.photosAria')} />
    </div>
  )
}

/** How the check-in is confirmed: the customer signs, or the customer is not there (AUT-3913). */
function CheckInConfirmation({
  record,
  absence,
  missing,
  signature,
}: Pick<Props, 'record' | 'absence' | 'missing'> & { signature: ComponentProps<typeof CheckInSignatureSlot> }) {
  if (record.customer_absent_reason) {
    return <CheckInAbsentRecord reason={record.customer_absent_reason} recordedByName={record.recorded_by_name} />
  }
  if (signature.readOnly) return <CheckInSignatureSlot {...signature} />
  return (
    <>
      <CheckInAbsentChoice absence={absence} missingReason={missing.includes('absenceReason')} />
      {!absence.absent && (
        <CheckInSignatureSlot
          {...signature}
          missing={{
            acknowledged: missing.includes('acknowledged'),
            name: missing.includes('name'),
            signature: missing.includes('signature'),
          }}
        />
      )}
    </>
  )
}

export function CheckInReviewStep({
  orderId,
  orderNumber,
  vehicleLabel,
  draft,
  record,
  readOnly,
  signedByName,
  onSignedByNameChange,
  acknowledged,
  onAcknowledgedChange,
  signaturePadRef,
  signaturePreviewUrl,
  media,
  localPreviewUrls,
  onInkChange,
  missing,
  pendingPhotos = {},
  mediaUnavailable = false,
  onReloadMedia = () => undefined,
  signatureInkRef,
  signatureBasis,
  absence,
}: Props) {
  const { t } = useTranslation('workshop')
  // A completed check-in shows the frozen record; whatever is still queued never became part of it.
  const photos = { media, localPreviewUrls, pending: readOnly ? {} : pendingPhotos }

  return (
    <div className="space-y-8" data-testid="check-in-step-review">
      <section aria-labelledby="check-in-review-heading">
        <h2 id="check-in-review-heading" className="text-xl font-semibold">
          {t('checkIn.steps.review.title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {vehicleLabel
            ? t('checkIn.steps.review.subtitle', { orderNumber, vehicle: vehicleLabel })
            : t('checkIn.steps.review.subtitleNoVehicle', { orderNumber })}
        </p>
        <VehicleFacts draft={draft} />
        <ConditionFacts draft={draft} />
        <DamageList draft={draft} {...photos} />
        <CheckInReviewMediaAlert show={mediaUnavailable} onReload={onReloadMedia} />
        <UnassignedPhotos draft={draft} {...photos} />
        {record.status === 'COMPLETED' && record.completed_at && (
          <p className="mt-4 text-sm text-success" data-testid="check-in-completed-banner">
            {t('checkIn.review.completedAt', {
              date: formatDateTime(record.completed_at),
            })}
          </p>
        )}
      </section>

      <CheckInChecklistSummary orderId={orderId} />
      <CheckInConfirmation
        record={record}
        absence={absence}
        missing={missing}
        signature={{
          readOnly,
          signedByName,
          onSignedByNameChange,
          acknowledged,
          onAcknowledgedChange,
          padRef: signaturePadRef,
          signaturePreviewUrl,
          onInkChange,
          inkRef: signatureInkRef,
          inkBasis: signatureBasis,
        }}
      />
    </div>
  )
}
