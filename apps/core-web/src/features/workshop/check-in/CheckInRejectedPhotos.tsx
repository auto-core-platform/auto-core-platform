import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createRemoveRejectedCheckInPhotosAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

function RejectedThumbnail({ blob }: { blob: Blob }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  const { t } = useTranslation('workshop')
  return (
    <img
      src={src}
      alt={t('checkIn.media.rejectedAlt')}
      className="h-16 w-16 rounded-md border-2 border-destructive object-cover"
    />
  )
}

/** Photos the API refused for good: visible until the advisor removes them. */
export function CheckInRejectedPhotos({
  orderId,
  photos,
  onRemove,
}: {
  orderId: string
  photos: CheckInQueuedPhotoRecord[]
  onRemove: () => void
}) {
  const { t } = useTranslation('workshop')
  if (photos.length === 0) return null
  return (
    <div className="space-y-2" data-testid="check-in-rejected-photos">
      <p role="alert" className="text-sm text-destructive">
        {t('checkIn.media.rejected', { count: photos.length })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {photos.map((photo) => (
          <RejectedThumbnail key={photo.clientUploadId} blob={photo.blob} />
        ))}
        <CheckInRegistryButton
          createAction={createRemoveRejectedCheckInPhotosAction}
          recordId={orderId}
          enabled
          onRun={onRemove}
          variant="outline"
          showIcon={false}
          className="min-h-11"
        />
      </div>
    </div>
  )
}
