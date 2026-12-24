import { useState } from 'react'
import { withoutRejected } from './check-in-queued-photos'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'

/**
 * The photos the next damage marker gets. A refused photo never stays selected: once it is
 * removed, its id exists neither in the queue nor on the server and would block every save.
 */
export function useDamagePhotoSelection(rejected: {
  photos: CheckInQueuedPhotoRecord[]
  onRemove: () => void
}) {
  const [selected, setSelected] = useState<string[]>([])
  const selectedIds = withoutRejected(selected, String, rejected.photos)

  return {
    selectedIds,
    select: (mediaId: string) =>
      setSelected((previous) => (previous.includes(mediaId) ? previous : [...previous, mediaId])),
    deselect: (mediaId: string) =>
      setSelected((previous) => previous.filter((id) => id !== mediaId)),
    replace: setSelected,
    toggle: (mediaId: string) =>
      setSelected((previous) =>
        previous.includes(mediaId)
          ? previous.filter((id) => id !== mediaId)
          : [...previous, mediaId],
      ),
    clear: () => setSelected([]),
    removeRejected: () => {
      setSelected((previous) => withoutRejected(previous, String, rejected.photos))
      rejected.onRemove()
    },
  }
}
