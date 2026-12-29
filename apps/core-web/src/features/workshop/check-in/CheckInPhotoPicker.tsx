import { useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { createRetryCheckInPhotoSelectionAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import type { CheckInPhotoCapture } from './useCheckInPhotoCapture'

const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp'

function HiddenPhotoInput({
  inputRef,
  testId,
  camera,
  onFiles,
}: {
  inputRef: RefObject<HTMLInputElement | null>
  testId: string
  camera: boolean
  onFiles: (files: File[]) => void
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept={PHOTO_ACCEPT}
      capture={camera ? 'environment' : undefined}
      multiple={!camera}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      data-testid={testId}
      onChange={(event) => {
        onFiles(Array.from(event.target.files ?? []))
        event.target.value = ''
      }}
    />
  )
}

/** "Take photo" (camera) and "From gallery" (several at once), with the progress of the selection. */
export function CheckInPhotoPicker({
  orderId,
  capture,
  readOnly,
  waitingIds,
  rejectedIds,
  onFiles,
}: {
  orderId: string
  capture: CheckInPhotoCapture
  readOnly: boolean
  /** Queued photos the server does not have yet. */
  waitingIds: string[]
  rejectedIds: string[]
  onFiles: (files: File[]) => void
}) {
  const { t } = useTranslation('workshop')
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const { batchIds, preparingIds, notAdded } = capture
  const busy = preparingIds.length > 0
  const onTheWay = batchIds.filter((id) => preparingIds.includes(id) || waitingIds.includes(id))
  const refused = batchIds.filter((id) => rejectedIds.includes(id))

  return (
    <div className="space-y-2">
      <HiddenPhotoInput inputRef={cameraRef} testId="check-in-camera-input" camera onFiles={onFiles} />
      <HiddenPhotoInput inputRef={galleryRef} testId="check-in-gallery-input" camera={false} onFiles={onFiles} />
      <div className="flex flex-wrap gap-2">
        <Button
          data-action-exempt="ui-state"
          type="button"
          className="min-h-11"
          disabled={readOnly || busy}
          onClick={() => cameraRef.current?.click()}
        >
          {busy ? t('checkIn.media.uploading') : t('checkIn.media.capture')}
        </Button>
        <Button
          data-action-exempt="ui-state"
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={readOnly || busy}
          onClick={() => galleryRef.current?.click()}
        >
          {t('checkIn.media.gallery')}
        </Button>
      </div>
      {batchIds.length > 1 && onTheWay.length > 0 && (
        <p role="status" className="text-sm text-muted-foreground" data-testid="check-in-photo-progress">
          {t('checkIn.media.progress', {
            done: batchIds.length - onTheWay.length - refused.length,
            total: batchIds.length,
          })}
        </p>
      )}
      {notAdded.length > 0 && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="alert" className="min-w-0 break-all text-destructive">
            {t('checkIn.media.notAdded', { names: notAdded.map((photo) => photo.file.name).join(', ') })}
          </p>
          <CheckInRegistryButton
            createAction={createRetryCheckInPhotoSelectionAction}
            recordId={orderId}
            enabled={!busy}
            onRun={() => void capture.retryNotAdded(waitingIds)}
            variant="outline"
            showIcon={false}
            className="min-h-11"
          />
        </div>
      )}
    </div>
  )
}
