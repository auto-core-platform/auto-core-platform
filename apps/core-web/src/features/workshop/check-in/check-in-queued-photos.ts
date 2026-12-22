import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

export function splitQueuedPhotos(photos: CheckInQueuedPhotoRecord[]) {
  return {
    waitingPhotoIds: photos.filter((p) => p.status !== 'rejected').map((p) => p.clientUploadId),
    rejectedPhotos: photos.filter((p) => p.status === 'rejected'),
  }
}
