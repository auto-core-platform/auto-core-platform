import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { deleteWorkshopCheckInMedia } from '@/api/workshop-check-in'
import { describeWorkshopCheckInError } from './check-in-errors'
import { wasCheckInPhotoSent } from './check-in-offline-photo-queue'
import type { CheckInSendTurn } from './check-in-send'

type Options = {
  orderId: string
  queuedUploadIds: string[]
  serverMedia: Array<{ id: string }> | undefined
  removeQueuedPhoto: (mediaId: string) => Promise<void>
  /** Saves pending draft edits, so the delete runs against the latest revision. */
  flushDraft: () => Promise<unknown>
  /** Shared with draft saves and uploads, which move the revision too. */
  sendTurn: CheckInSendTurn
  refetchRevision: () => Promise<number | undefined>
  /** The server dropped the photo, also from the damage markers it stored. */
  onDeleted: (mediaId: string) => void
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
   * The delete takes a send turn, so no queued photo is sent between reading the revision and the delete.
   * The draft is saved before, because that save takes a turn too.
   */
  const deleteOnServer = async (mediaId: string, onDeleted: () => void) => {
    await optionsRef.current.flushDraft()
    const { orderId, sendTurn, refetchRevision } = optionsRef.current
    return sendTurn.run(async () => {
      const known = await refetchRevision()
      if (known === undefined) return false
      const from = sendTurn.revision(known)
      const deleted = await deleteWorkshopCheckInMedia(orderId, mediaId, from)
      if (deleted) sendTurn.noteRevision(from)
      onDeleted()
      // Not awaited: without network a refetch stays open until the network is back.
      void refetchRevision()
      return true
    })
  }

  /**
   * `onGone` runs as soon as the photo is off the queue or deleted on the server. Nothing that waits for the
   * network may come before it for a queued photo, or the draft on the device keeps a dead photo id.
   */
  const removeOne = async (mediaId: string, onGone: () => void): Promise<boolean> => {
    const queued = optionsRef.current.queuedUploadIds.includes(mediaId)
    const onServer = isOnServer(mediaId, queued)
    const drop = () => {
      onGone()
      setRemovedIds((previous) => [...previous, mediaId])
    }
    // Only on the device: the draft is cleaned together with the queue entry.
    if (!onServer) drop()
    if (queued) await optionsRef.current.removeQueuedPhoto(mediaId)
    const dropDeleted = () => {
      optionsRef.current.onDeleted(mediaId)
      drop()
    }
    if (onServer && !(await deleteOnServer(mediaId, dropDeleted))) return false
    await optionsRef.current.onRemoved(mediaId)
    return true
  }

  const remove = async (mediaId: string, onGone: () => void): Promise<boolean> => {
    setRemovingIds((previous) => [...previous, mediaId])
    try {
      return await removeOne(mediaId, onGone)
    } catch (error: unknown) {
      toast.error(describeWorkshopCheckInError(error))
      return false
    } finally {
      setRemovingIds((previous) => previous.filter((id) => id !== mediaId))
    }
  }

  return { remove, removingIds, removedIds }
}
