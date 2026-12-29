import type { CheckInDamageMarker, WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

/** `waiting` still gets uploaded on its own; `missing` gave up and will not be in the signed record. */
export type CheckInPendingPhotoState = 'waiting' | 'missing'
export type CheckInPendingPhotos = Record<string, CheckInPendingPhotoState>

/** What the summary says about a queued photo depends on this much of it. */
export type QueuedPhotoState = Pick<CheckInQueuedPhotoRecord, 'clientUploadId' | 'status' | 'nextRetryAt'>

/** Why the photo list cannot be signed yet. */
export type CheckInPhotoBlock = { kind: 'photosWaiting'; count: number } | { kind: 'photosUnavailable' }

export function pendingCheckInPhotos(queued: QueuedPhotoState[]): CheckInPendingPhotos {
  return Object.fromEntries(
    queued.map((photo) => [
      photo.clientUploadId,
      photo.status === 'rejected' || (photo.status === 'failed' && photo.nextRetryAt === null) ? 'missing' : 'waiting',
    ]),
  )
}

export function checkInPhotoBlock(input: {
  pending: CheckInPendingPhotos
  mediaUnavailable: boolean
}): CheckInPhotoBlock | null {
  if (input.mediaUnavailable) return { kind: 'photosUnavailable' }
  const count = Object.values(input.pending).filter((state) => state === 'waiting').length
  return count > 0 ? { kind: 'photosWaiting', count } : null
}

export function markedMediaIds(markers: CheckInDamageMarker[]): Set<string> {
  return new Set(markers.flatMap((marker) => marker.media_ids))
}

/** A local entry counts only while its upload is queued or once the server confirmed it (not after a discard). */
export function liveSessionMedia(
  sessionMedia: WorkshopCheckInMedia[],
  queued: CheckInQueuedPhotoRecord[],
): WorkshopCheckInMedia[] {
  const queuedIds = new Set(queued.map((photo) => photo.clientUploadId))
  return sessionMedia.filter((item) => item.processing_status !== 'PENDING' || queuedIds.has(item.id))
}

/** Every photo no damage marker shows, uploaded or still queued — the PDF's "Fotos" section plus what is pending. */
export function unassignedPhotoIds(
  media: WorkshopCheckInMedia[],
  pending: CheckInPendingPhotos,
  markers: CheckInDamageMarker[],
): string[] {
  const marked = markedMediaIds(markers)
  const ids = new Set([...media.map((item) => item.id), ...Object.keys(pending)])
  return [...ids].filter((id) => !marked.has(id))
}

/** Everything the flow needs about photos: what blocks completion, and what the summary shows. */
export function checkInPhotoState(
  queued: CheckInQueuedPhotoRecord[],
  mediaQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown },
  /** Picked photos that are not in the queue yet: completing waits for them too. */
  preparingIds: string[] = [],
) {
  const pending = pendingCheckInPhotos(queued)
  return {
    block: checkInPhotoBlock({
      pending: { ...pending, ...Object.fromEntries(preparingIds.map((id) => [id, 'waiting' as const])) },
      mediaUnavailable: mediaQuery.isError || mediaQuery.isLoading,
    }),
    givenUp: Object.keys(pending).filter((id) => pending[id] === 'missing'),
    summary: {
      pendingPhotos: pending,
      mediaUnavailable: mediaQuery.isError,
      onReloadMedia: () => void mediaQuery.refetch(),
    },
  }
}
