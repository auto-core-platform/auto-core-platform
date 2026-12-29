import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  fetchOrderDocument,
  fetchOrderPhoto,
  useDeleteOrderDocument,
  useRestoreOrderDocument,
  type FileStore,
} from '@/api/workshop/order-files'
import type { OrderFileTarget } from '@/features/actions/order-document-actions'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/** Runs a request and says why it failed. */
export async function attempt(request: () => Promise<unknown>, failure: string) {
  try {
    await request()
  } catch (error) {
    toast.error(getErrorMessage(error, failure))
  }
}

/** Download, delete and undo of one file, for the row buttons and for Cmd+K. */
export function useFileRunners(store: FileStore) {
  const { t } = useTranslation('workshop')
  const { mutateAsync: deleteDocument, isPending: deleting } = useDeleteOrderDocument(store)
  const { mutateAsync: restoreDocument, isPending: restoring } = useRestoreOrderDocument(store)
  const run = useMemo(
    () => ({
      open: ({ id, source, downloadName }: OrderFileTarget) =>
        void attempt(async () => {
          const fetchFile = source === 'photo' ? fetchOrderPhoto : fetchOrderDocument
          triggerBlobDownload(await fetchFile(store, id), downloadName)
        }, t('orderDocuments.openFailed')),
      remove: (id: string) => void attempt(() => deleteDocument(id), t('orderDocuments.deleteFailed')),
      restore: (id: string) => void attempt(() => restoreDocument(id), t('orderDocuments.restoreFailed')),
    }),
    [store, t, deleteDocument, restoreDocument],
  )
  return { run, deleting, restoring }
}
