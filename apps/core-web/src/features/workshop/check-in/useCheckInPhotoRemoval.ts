import { useRef } from 'react'
import { toast } from 'sonner'
import { deleteWorkshopCheckInMedia } from '@/api/workshop-check-in'
import { describeWorkshopCheckInError } from './check-in-errors'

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
  // One removal at a time: every server delete bumps the check-in revision.
  const chainRef = useRef<Promise<unknown>>(Promise.resolve())

  const removeOne = async (mediaId: string): Promise<boolean> => {
    const queued = options.queuedUploadIds.includes(mediaId)
    try {
      if (queued) await options.removeQueuedPhoto(mediaId)
      if (!queued || options.serverMedia?.some((item) => item.id === mediaId)) {
        await options.flushDraft()
        const revision = await options.refetchRevision()
        if (revision === undefined) return false
        await deleteWorkshopCheckInMedia(options.orderId, mediaId, revision)
        await options.refetchRevision()
      }
      await options.onRemoved(mediaId)
      return true
    } catch (error: unknown) {
      toast.error(describeWorkshopCheckInError(error))
      return false
    }
  }

  return (mediaId: string): Promise<boolean> => {
    const next = chainRef.current.then(() => removeOne(mediaId))
    chainRef.current = next
    return next
  }
}
