import { useEffect, useMemo, useState } from 'react'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

/** Photos still waiting for upload, shown in the gallery (also after a reload) so they can be removed. */
export function useCheckInQueuedMedia(
  queuedPhotos: CheckInQueuedPhotoRecord[],
  media: WorkshopCheckInMedia[],
  previewUrls: Record<string, string>,
) {
  const [queuedUrls, setQueuedUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    const urls = Object.fromEntries(
      queuedPhotos
        .filter((photo) => photo.blob instanceof Blob)
        .map((photo) => [photo.clientUploadId, URL.createObjectURL(photo.blob)]),
    )
    // Keep the same empty object, so an empty queue never causes another render.
    setQueuedUrls((previous) =>
      Object.keys(previous).length === 0 && Object.keys(urls).length === 0 ? previous : urls,
    )
    return () => {
      for (const url of Object.values(urls)) URL.revokeObjectURL(url)
    }
  }, [queuedPhotos])

  const allMedia = useMemo(() => {
    const known = new Set(media.map((item) => item.id))
    const queued = queuedPhotos
      .filter((photo) => !known.has(photo.clientUploadId))
      .map((photo): WorkshopCheckInMedia => ({
        id: photo.clientUploadId,
        purpose: 'CHECK_IN',
        mime_type: photo.mimeType,
        size_bytes: photo.sizeBytes,
        processing_status: 'PENDING',
      }))
    return [...media, ...queued]
  }, [media, queuedPhotos])

  return { media: allMedia, previewUrls: { ...queuedUrls, ...previewUrls } }
}
