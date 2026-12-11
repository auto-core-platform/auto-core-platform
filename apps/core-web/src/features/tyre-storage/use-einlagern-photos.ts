import { useState } from 'react'
import { uploadTyreStorageMedia } from '@/api/tyre-measurements'
import { generateId } from '@/lib/id'

/** Wheel photos of the Einlagern dialog: uploaded on capture (no work order needed), attached to the wheels on save. */
export function useEinlagernPhotos() {
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({})
  const onPhoto = async (file: File) => {
    const item = await uploadTyreStorageMedia({ file, clientUploadId: generateId() })
    const url = item.preview_url
    if (url) setMediaUrls((current) => ({ ...current, [item.id]: url }))
    return item.id
  }
  return { onPhoto, mediaUrls }
}
