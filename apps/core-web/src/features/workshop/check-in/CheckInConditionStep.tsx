import { createRetryCheckInUploadsAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import { useTranslation } from 'react-i18next'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInDraftPatch, CheckInDraftSnapshot } from './check-in-draft'
import { CheckInDamageSection } from './CheckInDamageSection'
import { CheckInPhotoGallery } from './CheckInPhotoGallery'
import { CheckInPhotoPicker } from './CheckInPhotoPicker'
import type { CheckInPhotoCapture } from './useCheckInPhotoCapture'
import { CheckInRejectedPhotos } from './CheckInRejectedPhotos'
import { withoutRejected } from './check-in-queued-photos'
import { markedMediaIds } from './check-in-review-photos'
import { useCheckInDamageEditor } from './useCheckInDamageEditor'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

type Props = {
  orderId: string
  draft: CheckInDraftSnapshot
  readOnly: boolean
  expectedRevision: number
  media: WorkshopCheckInMedia[]
  localPreviewUrls: Record<string, string>
  capture: CheckInPhotoCapture
  /** Queued photos whose last upload attempt failed. */
  failedUploadIds: string[]
  onPatch: (patch: CheckInDraftPatch) => void
  /** Calls `onGone` once the photo is gone, also while later refreshes still wait for the network. */
  onRemovePhoto: (mediaId: string, onGone: () => void) => Promise<boolean>
  removingPhotoIds: string[]
  pendingUploadIds: string[]
  onRetryUploads: () => void
  /** Photos the API refused for good, and how to discard them. */
  rejected: { photos: CheckInQueuedPhotoRecord[]; onRemove: () => void }
}

export function CheckInConditionStep({
  orderId,
  draft,
  readOnly,
  expectedRevision: _expectedRevision,
  media,
  localPreviewUrls,
  capture,
  failedUploadIds,
  onPatch,
  onRemovePhoto,
  removingPhotoIds,
  pendingUploadIds,
  onRetryUploads,
  rejected,
}: Props) {
  const { t } = useTranslation('workshop')
  const damage = useCheckInDamageEditor({
    markers: draft.damage_markers,
    onPatch,
    rejected,
    // A selected photo can be gone meanwhile (discarded draft).
    isPhotoAvailable: (id) => pendingUploadIds.includes(id) || media.some((item) => item.id === id),
  })

  /** One photo goes to the next damage marker; a whole series does not. */
  const addPhotos = (files: File[]) =>
    void capture.addPhotos(files, pendingUploadIds, files.length === 1 ? damage.selectPhoto : undefined)

  const removePhoto = (mediaId: string) => {
    damage.deselectPhoto(mediaId)
    capture.forget(mediaId)
    void onRemovePhoto(mediaId, () => damage.dropPhoto(mediaId))
  }

  const allMedia = withoutRejected(media, (item) => item.id, rejected.photos)

  return (
    <div className="space-y-8" data-testid="check-in-step-condition">
      <section aria-labelledby="check-in-photos-heading" className="space-y-4">
        <h2 id="check-in-photos-heading" className="text-xl font-semibold">
          {t('checkIn.steps.condition.photosTitle')}
        </h2>
        <CheckInPhotoPicker
          orderId={orderId}
          capture={capture}
          readOnly={readOnly}
          waitingIds={pendingUploadIds}
          rejectedIds={rejected.photos.map((photo) => photo.clientUploadId)}
          onFiles={addPhotos}
        />
        {pendingUploadIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{t('checkIn.media.pendingUploads', { count: pendingUploadIds.length })}</span>
            <CheckInRegistryButton
              createAction={createRetryCheckInUploadsAction}
              recordId={orderId}
              enabled
              onRun={onRetryUploads}
              variant="outline"
              showIcon={false}
              className="min-h-11"
            />
          </div>
        )}
        <CheckInRejectedPhotos
          orderId={orderId}
          photos={rejected.photos}
          onRemove={damage.removeRejected}
        />
        <CheckInPhotoGallery
          orderId={orderId}
          media={allMedia}
          assignedMediaIds={markedMediaIds(draft.damage_markers)}
          localPreviewUrls={localPreviewUrls}
          pendingUploadIds={pendingUploadIds}
          failedUploadIds={failedUploadIds}
          selectedMediaIds={damage.form.mediaIds}
          removingMediaIds={removingPhotoIds}
          readOnly={readOnly}
          onToggle={damage.togglePhoto}
          onRemove={removePhoto}
        />
      </section>

      <CheckInDamageSection
        editor={damage}
        markers={draft.damage_markers}
        readOnly={readOnly}
        isCapturing={capture.preparingIds.length === 1}
      />
    </div>
  )
}
