import { useEffect, useRef, useState } from 'react'
import { generateId } from '@/lib/id'
import type { QueuedUpload } from '../types'

type UploadQueueOptions = {
  upload: (file: File) => Promise<{ id: string }>
  onUploaded: (item: QueuedUpload, saved: { id: string }) => void
  onFailed: (error: unknown) => void
}

/** Uploads the picked files one after the other; each keeps its own state and can be retried or dropped. */
export function useUploadQueue({ upload, onUploaded, onFailed }: UploadQueueOptions) {
  const [queue, setQueue] = useState<QueuedUpload[]>([])
  const chainRef = useRef<Promise<void>>(Promise.resolve())
  const droppedRef = useRef(new Set<string>())
  const previewUrlsRef = useRef(new Set<string>())

  useEffect(() => {
    const previewUrls = previewUrlsRef.current
    return () => {
      for (const url of previewUrls) URL.revokeObjectURL(url)
    }
  }, [])

  const setStatus = (key: string, status: QueuedUpload['status']) =>
    setQueue((previous) => previous.map((item) => (item.key === key ? { ...item, status } : item)))

  const run = async (item: QueuedUpload) => {
    if (droppedRef.current.has(item.key)) return
    setStatus(item.key, 'uploading')
    try {
      const saved = await upload(item.file)
      setQueue((previous) => previous.filter((queued) => queued.key !== item.key))
      onUploaded(item, saved)
    } catch (error: unknown) {
      setStatus(item.key, 'failed')
      onFailed(error)
    }
  }

  const schedule = (item: QueuedUpload) => {
    chainRef.current = chainRef.current.then(() => run(item))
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
      return { key: generateId(), file, previewUrl, status: 'waiting' }
    })
    setQueue((previous) => [...previous, ...items])
    return Promise.all(items.map(schedule))
  }

  const retry = (key: string) => {
    const item = queue.find((queued) => queued.key === key)
    if (item?.status !== 'failed') return
    setStatus(key, 'waiting')
    void schedule(item)
  }

  const drop = (key: string) => {
    droppedRef.current.add(key)
    revoke(queue.find((queued) => queued.key === key)?.previewUrl ?? null)
    setQueue((previous) => previous.filter((queued) => queued.key !== key))
  }

  return { queue, enqueue, retry, drop, revoke }
}
