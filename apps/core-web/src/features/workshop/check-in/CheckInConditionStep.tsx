import { useRef, useState } from 'react'
import { createRetryCheckInUploadsAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { generateId } from '@/lib/id'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import { describeWorkshopCheckInError } from './check-in-errors'
import type { CheckInDraftPatch, CheckInDraftSnapshot } from './check-in-draft'
import { CheckInDamageSection } from './CheckInDamageSection'
import { CheckInPhotoGallery } from './CheckInPhotoGallery'
import { CheckInRejectedPhotos } from './CheckInRejectedPhotos'
import { withoutRejected } from './check-in-queued-photos'
import { markedMediaIds } from './check-in-review-photos'
import { useCheckInDamageEditor } from './useCheckInDamageEditor'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp'

type Props = {
  orderId: string
  draft: CheckInDraftSnapshot
  readOnly: boolean
  expectedRevision: number
  media: WorkshopCheckInMedia[]
  localPreviewUrls: Record<string, string>
  onRegisterPreview: (mediaId: string, objectUrl: string) => void
  onPatch: (patch: CheckInDraftPatch) => void
  /** Calls `onGone` once the photo is gone, also while later refreshes still wait for the network. */
  onRemovePhoto: (mediaId: string, onGone: () => void) => Promise<boolean>
  removingPhotoIds: string[]
  onRevisionBump: () => void
  onMediaUploaded: (media: WorkshopCheckInMedia) => void
  onQueuePhoto: (file: File, clientUploadId: string) => Promise<void>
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
  onRegisterPreview,
  onPatch,
  onRemovePhoto,
  removingPhotoIds,
  onRevisionBump,
  onMediaUploaded,
  onQueuePhoto,
  pendingUploadIds,
  onRetryUploads,
  rejected,
}: Props) {
  const { t } = useTranslation('workshop')
  const [isCapturing, setIsCapturing] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const damage = useCheckInDamageEditor({
    markers: draft.damage_markers,
    onPatch,
    rejected,
    // A selected photo can be gone meanwhile (discarded draft).
    isPhotoAvailable: (id) => pendingUploadIds.includes(id) || media.some((item) => item.id === id),
  })

  const handleCapture = async (file: File) => {
    if (readOnly) {
      return
    }
    const clientUploadId = generateId()
    setIsCapturing(true)
    try {
      // The flow owns the URL: step 3 still shows it after this step is gone.
      onRegisterPreview(clientUploadId, URL.createObjectURL(file))
      await onQueuePhoto(file, clientUploadId)
      // Selected only once it is queued, so a marker never points at a photo nobody holds.
      damage.selectPhoto(clientUploadId)
      onMediaUploaded({
        id: clientUploadId,
        purpose: 'CHECK_IN',
        mime_type: file.type || 'image/jpeg',
        size_bytes: file.size,
        processing_status: 'PENDING',
      })
      onRevisionBump()
      toast.success(t('checkIn.media.queued'))
    } catch (error: unknown) {
      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code?: string }).code)
          : ''
      if (code === 'CHECK_IN_OFFLINE_QUOTA') {
        toast.error(t('checkIn.offline.quotaExceeded'))
      } else {
        toast.error(describeWorkshopCheckInError(error))
      }
    } finally {
      setIsCapturing(false)
    }
  }

  const removePhoto = (mediaId: string) => {
    damage.deselectPhoto(mediaId)
    void onRemovePhoto(mediaId, () => damage.dropPhoto(mediaId))
  }

  const allMedia = withoutRejected(media, (item) => item.id, rejected.photos)

  return (
    <div className="space-y-8" data-testid="check-in-step-condition">
      <section aria-labelledby="check-in-photos-heading" className="space-y-4">
        <h2 id="check-in-photos-heading" className="text-xl font-semibold">
          {t('checkIn.steps.condition.photosTitle')}
        </h2>
        <input
          id="check-in-camera-input"
          ref={fileInputRef}
          type="file"
          accept={PHOTO_ACCEPT}
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="check-in-camera-input"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) {
              void handleCapture(file)
            }
            event.target.value = ''
          }}
        />
        <Button
          data-action-exempt="ui-state"
          type="button"
          className="min-h-11"
          disabled={readOnly || isCapturing}
          onClick={() => fileInputRef.current?.click()}
        >
          {isCapturing ? t('checkIn.media.uploading') : t('checkIn.media.capture')}
        </Button>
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
        isCapturing={isCapturing}
      />
    </div>
  )
}
