import { useState, type ChangeEvent, type DragEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, CircleAlert, Clock, Loader2 } from 'lucide-react'
import { can } from '@/access/access'
import type { VehicleMediaDto } from '@/api/vehicle-stock-photos'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { cn } from '@/lib/utils'
import { usePhotoUploadQueue, type PhotoUpload } from './use-photo-upload-queue'
import type { VehiclePhotoActionProps } from './use-vehicle-photo-actions'

const ACCEPTED_PHOTOS = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif'

const STATE_ICONS = {
  waiting: Clock,
  uploading: Loader2,
  done: CheckCircle2,
  failed: CircleAlert,
} as const

function UploadRow({ upload }: { upload: PhotoUpload }) {
  const { t } = useTranslation('vehicleStock')
  const Icon = STATE_ICONS[upload.state]
  return (
    <li className={cn('flex items-start gap-2 text-sm', upload.state === 'failed' && 'text-destructive')}>
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', upload.state === 'uploading' && 'animate-spin')} aria-hidden="true" />
      <span className="min-w-0 break-words">
        {upload.name}: {t(`vehiclePhotos.state.${upload.state}`)}
        {upload.reason ? ` – ${upload.reason}` : null}
      </span>
    </li>
  )
}

/** Drop area, file picker and camera; hidden for members who may not upload. */
export function PhotoUploader({
  vehicleId,
  actions,
  fileInput,
  cameraInput,
  onUploaded,
}: {
  vehicleId: string
  actions: VehiclePhotoActionProps
  fileInput: RefObject<HTMLInputElement | null>
  cameraInput: RefObject<HTMLInputElement | null>
  onUploaded?: (photo: VehicleMediaDto) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const { uploads, addFiles } = usePhotoUploadQueue(vehicleId, onUploaded)
  const [dragging, setDragging] = useState(false)

  if (!can(actions.access, 'vehicle_stock.photo.upload')) return null

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(event.target.files ?? []))
    // The same file can be picked again after a failure.
    event.target.value = ''
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    addFiles(Array.from(event.dataTransfer.files))
  }

  return (
    <div className="space-y-2">
      <div
        data-testid="photo-drop-zone"
        className={cn('flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-4 text-center', dragging && 'border-primary bg-primary/5')}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p className="text-sm text-muted-foreground">{t('vehiclePhotos.dropHint')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <RegistryActionByIdButton {...actions} actionId={ENTITY_ACTION_IDS.vehiclePhotoUpload} className="min-h-11" />
          <RegistryActionByIdButton {...actions} actionId={ENTITY_ACTION_IDS.vehiclePhotoCamera} className="min-h-11 sm:hidden" />
        </div>
      </div>
      <input ref={fileInput} type="file" accept={ACCEPTED_PHOTOS} multiple hidden data-testid="photo-file-input" onChange={onPick} />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={onPick} />
      {uploads.length > 0 ? (
        <ul className="space-y-1" aria-live="polite">
          {uploads.map((upload) => (
            <UploadRow key={upload.key} upload={upload} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}
