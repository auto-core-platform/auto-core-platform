import { useCallback, useMemo, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { VehicleListingDto } from '@/api/vehicle-listing'
import type { VehicleMediaDto } from '@/api/vehicle-stock-photos'
import type { ListingDraft } from '@/features/vehicle-stock/listing/listing-draft'

/** Keeps the listing draft in step with uploads, cover changes and deleted photos. */
export function useListingPhotoSync({
  updateDraft,
  setSavedDraft,
  revisionRef,
  refetchListing,
  clearPendingSave,
}: {
  updateDraft: (patch: (current: ListingDraft) => Partial<ListingDraft>) => void
  setSavedDraft: Dispatch<SetStateAction<ListingDraft | null>>
  revisionRef: RefObject<number>
  refetchListing: () => Promise<{ data?: VehicleListingDto | null }>
  clearPendingSave: () => void
}) {
  // A new photo goes into the listing right away.
  const appendPhoto = useCallback(
    (photo: VehicleMediaDto) => {
      updateDraft((current) => ({
        photo_ids: [...current.photo_ids.filter((id) => id !== photo.id), photo.id],
      }))
    },
    [updateDraft],
  )

  // Cover changes and deletions happen in the API, which also changes the listing and its revision.
  const adoptServerChange = useCallback(
    async (change: (ids: string[]) => string[]) => {
      clearPendingSave()
      const { data } = await refetchListing()
      if (data) revisionRef.current = data.revision
      setSavedDraft((saved) => saved && { ...saved, photo_ids: change(saved.photo_ids) })
      updateDraft((current) => ({ photo_ids: change(current.photo_ids) }))
    },
    [clearPendingSave, refetchListing, revisionRef, setSavedDraft, updateDraft],
  )

  // The cover is the first listing photo; a listing without photos stays empty.
  const onCoverSet = useCallback(
    (photoId: string) =>
      adoptServerChange((ids) => (ids.length ? [photoId, ...ids.filter((id) => id !== photoId)] : ids)),
    [adoptServerChange],
  )

  const onDeleted = useCallback(
    (photoId: string) => adoptServerChange((ids) => ids.filter((id) => id !== photoId)),
    [adoptServerChange],
  )

  const photoHandlers = useMemo(() => ({ onCoverSet, onDeleted }), [onCoverSet, onDeleted])
  return { appendPhoto, photoHandlers }
}
