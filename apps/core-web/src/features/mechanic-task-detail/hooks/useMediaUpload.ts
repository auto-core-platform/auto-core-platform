import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useCreateMediaUploadPolicy,
  useMechanicTaskMedia,
  useRemoveTaskMedia,
  useSaveMediaMetadata,
} from '@/api/mechanic'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { ALLOWED_MEDIA_TYPES, MEDIA_UPLOAD_DONE_RESET_MS } from '../constants'
import { buildMediaTiles } from '../media-tiles'
import type { MediaAttachment, QueuedUpload, UploadState } from '../types'
import { StorageUploadError, uploadMediaFile } from '../upload-media-file'
import { useUploadQueue } from './useUploadQueue'

const MAX_FINDING_MEDIA = 20

function toUploadState(queue: QueuedUpload[], justDone: boolean): UploadState {
  if (queue.some((item) => item.status === 'waiting' || item.status === 'uploading')) return 'uploading'
  if (queue.some((item) => item.status === 'failed')) return 'error'
  return justDone ? 'done' : 'idle'
}

/**
 * Omitted media_ids make the server attach all task media: right while nothing was sent yet and the list is empty
 * or too long for the API limit. After a send an empty list means "no media", so sent photos do not come back.
 */
function toFindingMediaIds(attachedIds: string[], anySent: boolean): string[] | undefined {
  if (!anySent && (attachedIds.length === 0 || attachedIds.length > MAX_FINDING_MEDIA)) return undefined
  return attachedIds.slice(-MAX_FINDING_MEDIA)
}

function toastUploadFailed(error: unknown) {
  const key = error instanceof StorageUploadError ? 'storageFailed' : 'uploadFailed'
  const fallback = i18n.t(`workshop:mechanic.taskDetail.mediaToast.${key}`)
  toast.error(error instanceof StorageUploadError ? fallback : getErrorMessage(error, fallback))
}

/** "Uploaded" next to the buttons for a short moment after each stored file. */
function useUploadDoneFlash() {
  const [justDone, setJustDone] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }
  useEffect(() => clear, [])
  const flash = () => {
    setJustDone(true)
    clear()
    timerRef.current = setTimeout(() => setJustDone(false), MEDIA_UPLOAD_DONE_RESET_MS)
  }
  return { justDone, flash }
}

export function useMediaUpload(taskId: string, existingMediaIds: string[] = [], sentMediaIds: string[] = []) {
  const { t } = useTranslation('workshop')
  const createUploadPolicy = useCreateMediaUploadPolicy()
  const saveMediaMeta = useSaveMediaMetadata()
  const removeTaskMedia = useRemoveTaskMedia()
  const taskMedia = useMechanicTaskMedia(taskId, [...existingMediaIds, ...sentMediaIds])
  const { justDone, flash } = useUploadDoneFlash()
  const [attachments, setAttachments] = useState<MediaAttachment[]>([])
  const [locallySent, setLocallySent] = useState<string[]>([])
  const [removedIds, setRemovedIds] = useState<string[]>([])
  const [removing, setRemoving] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)

  const { queue, heldCount, enqueue, retry, drop, revoke } = useUploadQueue({
    upload: (file) =>
      uploadMediaFile(taskId, file, {
        createPolicy: createUploadPolicy.mutateAsync,
        saveMetadata: saveMediaMeta.mutateAsync,
      }),
    onUploaded: (item, saved) => {
      const attachment = { id: saved.id, name: item.file.name, mimeType: item.file.type, previewUrl: item.previewUrl }
      setAttachments((previous) =>
        previous.some((existing) => existing.id === saved.id) ? previous : [...previous, attachment],
      )
      flash()
      toast.success(t('mechanic.taskDetail.mediaToast.uploaded'))
    },
    onFailed: toastUploadFailed,
  })

  const handleFilesSelected = async (files: File[]) => {
    const allowed = files.filter((file) => ALLOWED_MEDIA_TYPES.has(file.type))
    if (allowed.length < files.length) toast.error(t('mechanic.taskDetail.mediaToast.unsupportedType'))
    await enqueue(allowed)
  }

  /** Removes a picked file that is still queued, or a stored photo no finding carries yet. */
  const removeMedia = async (key: string) => {
    if (queue.some((item) => item.key === key)) {
      drop(key)
      return
    }
    setRemoving(true)
    try {
      await removeTaskMedia.mutateAsync({ taskId, mediaId: key })
      revoke(attachments.find((item) => item.id === key)?.previewUrl ?? null)
      setAttachments((previous) => previous.filter((item) => item.id !== key))
      setRemovedIds((previous) => [...previous, key])
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, i18n.t('common:apiErrors.workshop.mechanic.removeMediaFailed')))
    } finally {
      setRemoving(false)
    }
  }

  const sentIds = new Set([...sentMediaIds, ...locallySent])
  const removed = new Set(removedIds)
  const attachedMediaIds = [...new Set([...existingMediaIds, ...attachments.map((item) => item.id)])].filter(
    (id) => !sentIds.has(id) && !removed.has(id),
  )

  /** After a finding went out: those photos stay visible, marked as sent; later uploads stay attached. */
  const markSent = (sent: string[]) => setLocallySent((previous) => [...previous, ...sent])

  return {
    uploadState: toUploadState(queue, justDone),
    /** A file is not on the server yet or is being removed: a finding must wait. */
    unfinished: removing || queue.some((item) => item.status !== 'failed'),
    /** Files that are sent once the connection is back. */
    waitingCount: heldCount,
    removing,
    fileInputRef,
    photoInputRef,
    handleFilesSelected,
    retryUpload: retry,
    removeMedia,
    tiles: buildMediaTiles({
      serverMedia: taskMedia.data ?? [],
      attachments,
      queue,
      sentIds,
      removedIds: removed,
    }),
    loadFailed: taskMedia.isError,
    reloadMedia: () => void taskMedia.refetch(),
    attachedMediaIds,
    sentCount: sentIds.size,
    findingMediaIds: toFindingMediaIds(attachedMediaIds, sentIds.size > 0),
    markSent,
  }
}
