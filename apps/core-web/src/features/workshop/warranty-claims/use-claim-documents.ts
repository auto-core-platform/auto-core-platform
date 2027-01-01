import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  fetchClaimArchive,
  fetchClaimDocument,
  useAttachClaimPhoto,
  useDeleteClaimDocument,
  useUploadClaimDocument,
  type ClaimDocument,
  type ClaimDocumentsRef,
} from '@/api/warranty-claim-documents'
import { ORDER_DOCUMENT_MAX_BYTES } from '@/api/workshop/order-files'
import { attempt } from '@/features/documents/useFileRunners'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

export type ClaimUpload = { key: string; name: string; error: string | null }

/** Uploads one after another; a finished file leaves the list, a failed one stays with its reason. */
function useClaimUploads(ref: ClaimDocumentsRef) {
  const { t } = useTranslation('workshop')
  const { mutateAsync } = useUploadClaimDocument(ref)
  const [uploads, setUploads] = useState<ClaimUpload[]>([])

  // The toast stays when the section is gone: submitting or opening another claim remounts it mid-upload.
  const fail = (key: string, name: string, error: string) => {
    toast.error(`${name}: ${error}`)
    setUploads((current) => current.map((upload) => (upload.key === key ? { ...upload, error } : upload)))
  }

  const addFiles = async (files: File[]) => {
    const queued = files.map((file) => ({ file, key: crypto.randomUUID() }))
    setUploads((current) => [
      ...current.filter((upload) => !upload.error),
      ...queued.map(({ file, key }) => ({ key, name: file.name, error: null })),
    ])
    for (const { file, key } of queued) {
      if (file.size > ORDER_DOCUMENT_MAX_BYTES) {
        fail(key, file.name, t('warranty.documents.tooLarge'))
        continue
      }
      try {
        await mutateAsync(file)
        setUploads((current) => current.filter((upload) => upload.key !== key))
      } catch (error) {
        fail(key, file.name, getErrorMessage(error, t('warranty.documents.uploadFailed')))
      }
    }
  }

  return { uploads, addFiles }
}

/** Ticking an order photo copies it into the claim, unticking removes the copy. */
function usePhotoSelection(ref: ClaimDocumentsRef, remove: (documentId: string) => Promise<unknown>) {
  const { t } = useTranslation('workshop')
  const { mutateAsync: attach } = useAttachClaimPhoto(ref)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())

  const toggle = async (photoId: string, selected: ClaimDocument | undefined) => {
    setPending((current) => new Set(current).add(photoId))
    await attempt(
      () => (selected ? remove(selected.id) : attach(photoId)),
      t(selected ? 'warranty.documents.deleteFailed' : 'warranty.documents.photoFailed'),
    )
    setPending((current) => new Set([...current].filter((id) => id !== photoId)))
  }

  return { pending, toggle }
}

/** Everything the "Unterlagen" section does with one claim's files. */
export function useClaimDocumentRunners(ref: ClaimDocumentsRef, archiveName: string) {
  const { t } = useTranslation('workshop')
  const { mutateAsync: deleteDocument } = useDeleteClaimDocument(ref)
  const { uploads, addFiles } = useClaimUploads(ref)
  const photos = usePhotoSelection(ref, deleteDocument)

  const download = (load: () => Promise<Blob>, name: string) =>
    attempt(async () => triggerBlobDownload(await load(), name), t('warranty.documents.openFailed'))

  return {
    uploads,
    addFiles,
    photos,
    open: (file: { id: string; name: string }) => void download(() => fetchClaimDocument(ref, file.id), file.name),
    downloadAll: () => void download(() => fetchClaimArchive(ref), archiveName),
    remove: async (documentId: string) => {
      try {
        await deleteDocument(documentId)
      } catch (error) {
        toast.error(getErrorMessage(error, t('warranty.documents.deleteFailed')))
      }
    },
  }
}
