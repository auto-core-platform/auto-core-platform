import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ORDER_DOCUMENT_MAX_BYTES, useUploadOrderDocument, type FileStore } from '@/api/workshop/order-files'
import { getErrorMessage } from '@/lib/error-utils'

export type OrderDocumentUpload = { key: string; name: string; error: string | null }

/** Uploads the chosen files one after another; a finished file leaves the list, a failed one stays with its reason. */
export function useFileUploads(store: FileStore) {
  const { t } = useTranslation('workshop')
  const { mutateAsync } = useUploadOrderDocument(store)
  const [uploads, setUploads] = useState<OrderDocumentUpload[]>([])

  const fail = (key: string, error: string) =>
    setUploads((current) => current.map((upload) => (upload.key === key ? { ...upload, error } : upload)))

  const addFiles = async (files: File[]) => {
    const queued = files.map((file) => ({ file, key: crypto.randomUUID() }))
    setUploads((current) => [
      ...current.filter((upload) => !upload.error),
      ...queued.map(({ file, key }) => ({ key, name: file.name, error: null })),
    ])
    for (const { file, key } of queued) {
      if (file.size > ORDER_DOCUMENT_MAX_BYTES) {
        fail(key, t('orderDocuments.tooLarge'))
        continue
      }
      try {
        await mutateAsync(file)
        setUploads((current) => current.filter((upload) => upload.key !== key))
      } catch (error) {
        fail(key, getErrorMessage(error, t('orderDocuments.uploadFailed')))
      }
    }
  }

  return { uploads, addFiles }
}
