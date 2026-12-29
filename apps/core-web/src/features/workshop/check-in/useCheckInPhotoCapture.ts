import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import { generateId } from '@/lib/id'
import { describeWorkshopCheckInError } from './check-in-errors'

export type CheckInPickedPhoto = { id: string; file: File }

type Options = {
  readOnly: boolean
  onRegisterPreview: (mediaId: string, objectUrl: string) => void
  onQueuePhoto: (file: File, clientUploadId: string) => Promise<unknown>
  onQueued: (media: WorkshopCheckInMedia) => void
}

function isSameFile(a: File, b: File): boolean {
  return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified
}

/**
 * Puts picked photos into the upload queue one after another. Lives in the flow, not in the step: a selection keeps
 * going, and stays visible, while the advisor is on another step.
 */
export function useCheckInPhotoCapture({ readOnly, onRegisterPreview, onQueuePhoto, onQueued }: Options) {
  const { t } = useTranslation('workshop')
  /** The last selection, plus earlier ones that were still on the way: the base of "3 of 8". */
  const [batchIds, setBatchIds] = useState<string[]>([])
  const [preparingIds, setPreparingIds] = useState<string[]>([])
  /** Picked photos the device could not queue, kept so they can be tried again. */
  const [notAdded, setNotAdded] = useState<CheckInPickedPhoto[]>([])

  const queueOne = async ({ id, file }: CheckInPickedPhoto) => {
    // The flow owns the URL: step 3 still shows it after step 2 is gone.
    onRegisterPreview(id, URL.createObjectURL(file))
    await onQueuePhoto(file, id)
    onQueued({
      id,
      purpose: 'CHECK_IN',
      mime_type: file.type || 'image/jpeg',
      size_bytes: file.size,
      processing_status: 'PENDING',
    })
  }

  const describeFailure = (error: unknown) =>
    (error as { code?: string } | null)?.code === 'CHECK_IN_OFFLINE_QUOTA'
      ? t('checkIn.offline.quotaExceeded')
      : describeWorkshopCheckInError(error)

  /** `onPhotoQueued` runs per photo once it is queued, so a marker never points at a photo nobody holds. */
  const addPhotos = async (files: File[], waitingIds: string[], onPhotoQueued?: (mediaId: string) => void) => {
    if (readOnly || files.length === 0) return
    const picked = files.map((file) => ({ id: generateId(), file }))
    const ids = picked.map((photo) => photo.id)
    const stillOnTheWay = (id: string) => waitingIds.includes(id) || preparingIds.includes(id)
    setBatchIds((previous) => (previous.some(stillOnTheWay) ? [...previous, ...ids] : ids))
    setPreparingIds((previous) => [...previous, ...ids])
    setNotAdded((previous) => previous.filter((old) => !files.some((file) => isSameFile(file, old.file))))
    const errors = new Set<string>()
    let queued = 0
    for (const photo of picked) {
      try {
        await queueOne(photo)
        queued += 1
        onPhotoQueued?.(photo.id)
      } catch (error: unknown) {
        errors.add(describeFailure(error))
        setNotAdded((previous) => [...previous, photo])
        setBatchIds((previous) => previous.filter((id) => id !== photo.id))
      } finally {
        setPreparingIds((previous) => previous.filter((id) => id !== photo.id))
      }
    }
    if (queued > 0) toast.success(t('checkIn.media.queued'))
    for (const message of errors) toast.error(message)
  }

  return {
    batchIds,
    preparingIds,
    notAdded,
    addPhotos,
    retryNotAdded: (waitingIds: string[]) => addPhotos(notAdded.map((photo) => photo.file), waitingIds),
    /** A photo the user removed no longer counts. */
    forget: (mediaId: string) => setBatchIds((previous) => previous.filter((id) => id !== mediaId)),
  }
}

export type CheckInPhotoCapture = ReturnType<typeof useCheckInPhotoCapture>
