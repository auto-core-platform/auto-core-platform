import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

export function splitQueuedPhotos(photos: CheckInQueuedPhotoRecord[]) {
  const rejectedPhotos = photos.filter((p) => p.status === 'rejected')
  return {
    waitingPhotoIds: photos.filter((p) => p.status !== 'rejected').map((p) => p.clientUploadId),
    failedPhotoIds: photos.filter((p) => p.status === 'failed').map((p) => p.clientUploadId),
    rejectedPhotos,
    rejectedPhotoIds: rejectedPhotos.map((p) => p.clientUploadId),
  }
}

/** Keeps only what does not belong to a refused photo. */
export function withoutRejected<T>(
  items: T[],
  idOf: (item: T) => string,
  rejected: CheckInQueuedPhotoRecord[],
): T[] {
  const ids = new Set(rejected.map((photo) => photo.clientUploadId))
  return items.filter((item) => !ids.has(idOf(item)))
}
