import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useCreateMediaUploadPolicy,
  useSaveMediaMetadata,
} from '@/api/mechanic'
import type { RequestMediaUploadPayload } from '@/api/mechanic'
import { isUnsentError } from '@/api/offline-write-error'
import { getErrorMessage } from '@/lib/error-utils'
import { ALLOWED_MEDIA_TYPES, MEDIA_UPLOAD_DONE_RESET_MS } from '../constants'
import type { MediaAttachment, UploadState } from '../types'
import { useWaitingFiles } from './useWaitingFiles'

const MAX_FINDING_MEDIA = 20

export function useMediaUpload(taskId: string, existingMediaIds: string[] = [], sentMediaIds: string[] = []) {
  const { t } = useTranslation('workshop')
  const createUploadPolicy = useCreateMediaUploadPolicy()
  const saveMediaMeta = useSaveMediaMetadata()
  const [uploadState, setUploadState] = useState<UploadState>('idle')
  const [attachments, setAttachments] = useState<MediaAttachment[]>([])
  const [sentIds, setSentIds] = useState<string[]>(sentMediaIds)
  const previewUrlsRef = useRef<string[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const uploadDoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const previewUrls = previewUrlsRef.current
    return () => {
      for (const url of previewUrls) URL.revokeObjectURL(url)
      if (uploadDoneTimerRef.current !== null) {
        clearTimeout(uploadDoneTimerRef.current)
      }
    }
  }, [])

  const sendFile = async (file: File): Promise<'sent' | 'offline' | 'failed'> => {
    setUploadState('uploading')
    try {
      const mimeType = file.type as RequestMediaUploadPayload['mimeType']
      const policy = await createUploadPolicy.mutateAsync({
        taskId,
        payload: { mimeType, sizeBytes: file.size, filename: file.name },
      })

      const formData = new FormData()
      for (const [key, value] of Object.entries(policy.formFields)) {
        formData.append(key, value)
      }
      formData.append('file', file)
      const uploadRes = await fetch(policy.uploadUrl, { method: 'POST', body: formData })
      if (!uploadRes.ok) {
        console.error(
          '[MechanicTaskDetail] Storage upload failed:',
          uploadRes.status,
          uploadRes.statusText,
        )
        setUploadState('error')
        toast.error(t('mechanic.taskDetail.mediaToast.storageFailed'))
        return 'failed'
      }

      const saved = await saveMediaMeta.mutateAsync({
        taskId,
        payload: {
          storageKey: policy.storageKey,
          storageBucket: policy.storageBucket,
          mimeType,
          sizeBytes: file.size,
        },
      })
      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : null
      if (previewUrl) previewUrlsRef.current.push(previewUrl)
      setAttachments((previous) =>
        previous.some((item) => item.id === saved.id)
          ? previous
          : [...previous, { id: saved.id, name: file.name, previewUrl }],
      )

      setUploadState('done')
      toast.success(t('mechanic.taskDetail.mediaToast.uploaded'))
      if (uploadDoneTimerRef.current !== null) {
        clearTimeout(uploadDoneTimerRef.current)
      }
      uploadDoneTimerRef.current = setTimeout(() => {
        setUploadState('idle')
        uploadDoneTimerRef.current = null
      }, MEDIA_UPLOAD_DONE_RESET_MS)
      return 'sent'
    } catch (error: unknown) {
      if (isUnsentError(error)) {
        setUploadState('idle')
        return 'offline'
      }
      setUploadState('error')
      toast.error(getErrorMessage(error, t('mechanic.taskDetail.mediaToast.uploadFailed')))
      return 'failed'
    }
  }

  const waiting = useWaitingFiles(sendFile)

  const handleFileSelected = async (file: File) => {
    if (!ALLOWED_MEDIA_TYPES.has(file.type)) {
      toast.error(t('mechanic.taskDetail.mediaToast.unsupportedType'))
      return
    }
    if ((await sendFile(file)) === 'offline') waiting.add(file)
  }

  const attachedMediaIds = [...new Set([...existingMediaIds, ...attachments.map((item) => item.id)])].filter(
    (id) => !sentIds.includes(id),
  )

  // Omitted media_ids make the server attach all task media: right while nothing was sent yet and the list is empty
  // or too long for the API limit. After a send an empty list means "no media", so sent photos do not come back.
  const findingMediaIds =
    sentIds.length === 0 && (attachedMediaIds.length === 0 || attachedMediaIds.length > MAX_FINDING_MEDIA)
      ? undefined
      : attachedMediaIds.slice(-MAX_FINDING_MEDIA)

  /** After a finding went out: only the photos that were sent leave the block; later uploads stay attached. */
  const markSent = (sent: string[]) => {
    setSentIds((previous) => [...previous, ...sent])
    setAttachments((previous) => {
      for (const item of previous) {
        if (sent.includes(item.id) && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
      return previous.filter((item) => !sent.includes(item.id))
    })
  }

  return {
    uploadState,
    setUploadState,
    fileInputRef,
    photoInputRef,
    handleFileSelected,
    waitingCount: waiting.count,
    /** True while a file is not on the server yet: being sent or waiting for the connection. */
    unfinished: uploadState === 'uploading' || waiting.count > 0,
    attachments,
    attachedMediaIds,
    sentCount: sentIds.length,
    findingMediaIds,
    markSent,
  }
}
