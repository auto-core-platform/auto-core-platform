import { useEffect, useRef, useState } from 'react'
import { isUnsentError } from '@/api/offline-write-error'
import { useOnBackOnline } from '@/hooks/useOnlineStatus'
import { generateId } from '@/lib/id'
import type { QueuedUpload } from '../types'

/** Weak Wi-Fi drops requests while the browser stays "online", so the retry is also timed. */
export const UPLOAD_RETRY_MS = 5_000

type UploadQueueOptions = {
  upload: (file: File) => Promise<{ id: string }>
  onUploaded: (item: QueuedUpload, saved: { id: string }) => void
  onFailed: (error: unknown) => void
}

/**
 * Uploads the picked files one after the other; each keeps its own state and can be retried or dropped.
 * A file that could not be sent for lack of a connection goes out again once it is back (AUT-3198).
 */
export function useUploadQueue({ upload, onUploaded, onFailed }: UploadQueueOptions) {
  const [queue, setQueue] = useState<QueuedUpload[]>([])
  const chainRef = useRef<Promise<void>>(Promise.resolve())
  const droppedRef = useRef(new Set<string>())
  const scheduledRef = useRef(new Set<string>())
  const previewUrlsRef = useRef(new Set<string>())

  useEffect(() => {
    const previewUrls = previewUrlsRef.current
    return () => {
      for (const url of previewUrls) URL.revokeObjectURL(url)
    }
  }, [])

  const patch = (key: string, changes: Partial<QueuedUpload>) =>
    setQueue((previous) => previous.map((item) => (item.key === key ? { ...item, ...changes } : item)))

  const run = async (item: QueuedUpload) => {
    if (droppedRef.current.has(item.key)) return
    patch(item.key, { status: 'uploading' })
    try {
      const saved = await upload(item.file)
      setQueue((previous) => previous.filter((queued) => queued.key !== item.key))
      onUploaded(item, saved)
    } catch (error: unknown) {
      if (isUnsentError(error)) {
        patch(item.key, { status: 'offline', held: true })
        return
      }
      patch(item.key, { status: 'failed', held: false })
      onFailed(error)
    }
  }

  const schedule = (item: QueuedUpload) => {
    if (scheduledRef.current.has(item.key)) return chainRef.current
    scheduledRef.current.add(item.key)
    chainRef.current = chainRef.current.then(() => run(item)).finally(() => scheduledRef.current.delete(item.key))
    return chainRef.current
  }

  const revoke = (url: string | null) => {
    if (!url) return
    URL.revokeObjectURL(url)
    previewUrlsRef.current.delete(url)
  }

  const enqueue = (files: File[]) => {
    const items = files.map<QueuedUpload>((file) => {
      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : null
      if (previewUrl) previewUrlsRef.current.add(previewUrl)
      return { key: generateId(), file, previewUrl, status: 'waiting', held: false }
    })
    setQueue((previous) => [...previous, ...items])
    return Promise.all(items.map(schedule))
  }

  const resend = (item: QueuedUpload) => {
    patch(item.key, { status: 'waiting' })
    void schedule(item)
  }

  const retry = (key: string) => {
    const item = queue.find((queued) => queued.key === key)
    if (item?.status === 'failed') resend(item)
  }

  const heldCount = queue.filter((item) => item.held).length
  useOnBackOnline(
    () => queue.filter((item) => item.status === 'offline').forEach(resend),
    heldCount > 0 ? UPLOAD_RETRY_MS : undefined,
  )

  const drop = (key: string) => {
    droppedRef.current.add(key)
    revoke(queue.find((queued) => queued.key === key)?.previewUrl ?? null)
    setQueue((previous) => previous.filter((queued) => queued.key !== key))
  }

  return { queue, heldCount, enqueue, retry, drop, revoke }
}
