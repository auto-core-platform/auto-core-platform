import type { CheckInDamageMarker, WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInDraftSnapshot } from './check-in-draft'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

/** `waiting` still gets uploaded on its own; `missing` gave up and will not be in the signed record. */
export type CheckInPendingPhotoState = 'waiting' | 'missing'
export type CheckInPendingPhotos = Record<string, CheckInPendingPhotoState>

/** Why the photo list cannot be signed yet. */
export type CheckInPhotoBlock = { kind: 'photosWaiting'; count: number } | { kind: 'photosUnavailable' }

export function pendingCheckInPhotos(queued: CheckInQueuedPhotoRecord[]): CheckInPendingPhotos {
  return Object.fromEntries(
    queued.map((photo) => [
      photo.clientUploadId,
      photo.status === 'failed' && photo.nextRetryAt === null ? 'missing' : 'waiting',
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

/** The draft as the server can accept it: photos whose upload gave up leave their marker, the marker stays. */
export function withoutMissingPhotos(
  snapshot: CheckInDraftSnapshot,
  queued: CheckInQueuedPhotoRecord[],
): CheckInDraftSnapshot {
  const pending = pendingCheckInPhotos(queued)
  const isMissing = (id: string) => pending[id] === 'missing'
  if (!snapshot.damage_markers.some((marker) => marker.media_ids.some(isMissing))) return snapshot
  return {
    ...snapshot,
    damage_markers: snapshot.damage_markers.map((marker) => ({
      ...marker,
      media_ids: marker.media_ids.filter((id) => !isMissing(id)),
    })),
  }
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
) {
  const pending = pendingCheckInPhotos(queued)
  return {
    block: checkInPhotoBlock({ pending, mediaUnavailable: mediaQuery.isError || mediaQuery.isLoading }),
    summary: {
      pendingPhotos: pending,
      mediaUnavailable: mediaQuery.isError,
      onReloadMedia: () => void mediaQuery.refetch(),
    },
  }
}
