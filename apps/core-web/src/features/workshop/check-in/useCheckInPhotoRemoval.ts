import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { deleteWorkshopCheckInMedia } from '@/api/workshop-check-in'
import { describeWorkshopCheckInError } from './check-in-errors'
import { wasCheckInPhotoSent } from './check-in-offline-photo-queue'
import {
  currentCheckInRevision,
  noteCheckInRevision,
  runWithCheckInRevision,
} from './check-in-revision-lock'

type Options = {
  orderId: string
  queuedUploadIds: string[]
  serverMedia: Array<{ id: string }> | undefined
  removeQueuedPhoto: (mediaId: string) => Promise<void>
  /** Saves pending draft edits, so the delete runs against the latest revision. */
  flushDraft: () => Promise<unknown>
  refetchRevision: () => Promise<number | undefined>
  onRemoved: (mediaId: string) => Promise<void>
}

/** Removes a check-in photo from the offline queue and, when it was already sent, from the server. */
export function useCheckInPhotoRemoval(options: Options) {
  // A removal can wait for its turn, so it reads the options of the render in which it runs.
  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
  })
  const [removingIds, setRemovingIds] = useState<string[]>([])
  const [removedIds, setRemovedIds] = useState<string[]>([])

  const isOnServer = (mediaId: string, queued: boolean) =>
    !queued ||
    wasCheckInPhotoSent(mediaId) ||
    Boolean(optionsRef.current.serverMedia?.some((item) => item.id === mediaId))

  /**
   * The delete holds the revision lock, so no queued photo is sent between reading the revision and the delete.
   * The draft is saved before, because that save takes the same lock.
   */
  const deleteOnServer = async (mediaId: string) => {
    await optionsRef.current.flushDraft()
    return runWithCheckInRevision(optionsRef.current.orderId, async () => {
      const { orderId, refetchRevision } = optionsRef.current
      const known = await refetchRevision()
      if (known === undefined) return false
      const deleted = await deleteWorkshopCheckInMedia(orderId, mediaId, currentCheckInRevision(orderId, known))
      if (deleted) noteCheckInRevision(orderId, deleted.revision)
      await refetchRevision()
      return true
    })
  }

  const removeOne = async (mediaId: string): Promise<boolean> => {
    const queued = optionsRef.current.queuedUploadIds.includes(mediaId)
    if (queued) await optionsRef.current.removeQueuedPhoto(mediaId)
    if (isOnServer(mediaId, queued) && !(await deleteOnServer(mediaId))) return false
    await optionsRef.current.onRemoved(mediaId)
    setRemovedIds((previous) => [...previous, mediaId])
    return true
  }

  const remove = async (mediaId: string): Promise<boolean> => {
    setRemovingIds((previous) => [...previous, mediaId])
    try {
      return await removeOne(mediaId)
    } catch (error: unknown) {
      toast.error(describeWorkshopCheckInError(error))
      return false
    } finally {
      setRemovingIds((previous) => previous.filter((id) => id !== mediaId))
    }
  }

  return { remove, removingIds, removedIds }
}
