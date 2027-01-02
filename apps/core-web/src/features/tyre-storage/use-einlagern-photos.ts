import { useState } from 'react'
import { useAccess } from '@/access/use-access'
import { canWriteTyreSet } from '@/features/actions/action-role-predicates'
import { uploadTyreStorageMedia } from '@/api/tyre-measurements'
import { generateId } from '@/lib/id'

/** Wheel photos of the Einlagern dialog: uploaded on capture (no work order needed), attached to the wheels on save. */
export function useEinlagernPhotos() {
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({})
  const access = useAccess()
  const onPhoto = async (file: File) => {
    const item = await uploadTyreStorageMedia({ file, clientUploadId: generateId() })
    const url = item.preview_url
    if (url) setMediaUrls((current) => ({ ...current, [item.id]: url }))
    return item.id
  }
  // Set photos are desk work like the fee; without the right the photo buttons are not offered.
  return { onPhoto: canWriteTyreSet(access) ? onPhoto : undefined, mediaUrls }
}
