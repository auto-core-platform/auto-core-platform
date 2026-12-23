import type { WorkshopCheckInInspection, WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInDraftSnapshot } from './check-in-draft'

/** The server stores JSON with its own key order, which must not count as a changed entry. */
function sortKeys(_key: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
}

/**
 * Everything the signature covers: the entries, the checklist and the check-in photos. A photo keeps
 * its id from the upload queue to the server, so a finished upload is not a change.
 */
export function checkInSignatureBasis(
  draft: CheckInDraftSnapshot,
  inspection: WorkshopCheckInInspection | undefined,
  mediaLists: Array<WorkshopCheckInMedia[] | undefined>,
  queuedPhotos: Array<{ clientUploadId: string }>,
): string {
  const photoIds = new Set([
    ...mediaLists
      .flatMap((list) => list ?? [])
      .filter((item) => item.purpose === 'CHECK_IN')
      .map((item) => item.id),
    ...queuedPhotos.map((photo) => photo.clientUploadId),
  ])
  return JSON.stringify([draft, inspection?.items, [...photoIds].sort()], sortKeys)
}
