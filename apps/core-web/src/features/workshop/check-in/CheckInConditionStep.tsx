import { useEffect, useRef, useState } from 'react'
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
import { useCheckInDamageEditor } from './useCheckInDamageEditor'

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
  onRemovePhoto: (mediaId: string) => Promise<boolean>
  removingPhotoIds: string[]
  onRevisionBump: () => void
  onMediaUploaded: (media: WorkshopCheckInMedia) => void
  onQueuePhoto: (file: File, clientUploadId: string) => Promise<void>
  pendingUploadIds: string[]
  onRetryUploads: () => void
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
}: Props) {
  const { t } = useTranslation('workshop')
  const [isCapturing, setIsCapturing] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const damage = useCheckInDamageEditor({ markers: draft.damage_markers, onPatch })
  const previewUrlsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    return () => {
      for (const url of previewUrlsRef.current) {
        URL.revokeObjectURL(url)
      }
      previewUrlsRef.current.clear()
    }
  }, [])

  const handleCapture = async (file: File) => {
    if (readOnly) {
      return
    }
    const clientUploadId = generateId()
    setIsCapturing(true)
    try {
      const preview = URL.createObjectURL(file)
      previewUrlsRef.current.add(preview)
      onRegisterPreview(clientUploadId, preview)
      damage.selectPhoto(clientUploadId)
      await onQueuePhoto(file, clientUploadId)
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

  const removePhoto = async (mediaId: string) => {
    damage.deselectPhoto(mediaId)
    if (await onRemovePhoto(mediaId)) {
      damage.dropPhoto(mediaId)
    }
  }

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
        <CheckInPhotoGallery
          orderId={orderId}
          media={media}
          localPreviewUrls={localPreviewUrls}
          pendingUploadIds={pendingUploadIds}
          selectedMediaIds={damage.form.mediaIds}
          removingMediaIds={removingPhotoIds}
          readOnly={readOnly}
          onToggle={damage.togglePhoto}
          onRemove={(mediaId) => void removePhoto(mediaId)}
        />
      </section>

      <CheckInDamageSection
        editor={damage}
        markers={draft.damage_markers}
        readOnly={readOnly}
      />
    </div>
  )
}
