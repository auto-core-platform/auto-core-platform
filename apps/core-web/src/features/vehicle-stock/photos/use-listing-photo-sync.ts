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

  // The cover is also the first photo of the listing.
  const onCoverSet = useCallback(
    (photoId: string) => {
      updateDraft((current) =>
        current.photo_ids.includes(photoId)
          ? { photo_ids: [photoId, ...current.photo_ids.filter((id) => id !== photoId)] }
          : {},
      )
    },
    [updateDraft],
  )

  // The API took the photo out of the listing and raised its revision.
  const onDeleted = useCallback(
    async (photoId: string) => {
      clearPendingSave()
      const { data } = await refetchListing()
      if (data) revisionRef.current = data.revision
      const without = (ids: string[]) => ids.filter((id) => id !== photoId)
      setSavedDraft((saved) => saved && { ...saved, photo_ids: without(saved.photo_ids) })
      updateDraft((current) => ({ photo_ids: without(current.photo_ids) }))
    },
    [clearPendingSave, refetchListing, revisionRef, setSavedDraft, updateDraft],
  )

  const photoHandlers = useMemo(() => ({ onCoverSet, onDeleted }), [onCoverSet, onDeleted])
  return { appendPhoto, photoHandlers }
}
