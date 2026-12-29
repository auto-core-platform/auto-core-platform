import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  fetchOrderDocument,
  fetchOrderPhoto,
  ORDER_DOCUMENT_CATEGORIES,
  useDeleteOrderDocument,
  useRestoreOrderDocument,
  useSetOrderDocumentCategory,
  type OrderDocument,
  type OrderDocumentCategory,
  type OrderPhoto,
} from '@/api/workshop/order-files'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createOrderDocumentRowActions, type OrderDocumentRowContext } from '@/features/actions/order-document-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { can } from '@/access/access'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

const BUTTON = 'min-h-11 min-w-11 sm:pointer-fine:min-h-8'

function useRowActions() {
  const { t } = useTranslation('workshop')
  const actions = useMemo(() => createOrderDocumentRowActions(t), [t])
  return { actions, access: useActionAccess() }
}

/** Runs a request and says why it failed. */
async function attempt(request: () => Promise<unknown>, failure: string) {
  try {
    await request()
  } catch (error) {
    toast.error(getErrorMessage(error, failure))
  }
}

function meta(person: string | null, at: string) {
  return [person, formatDateTime(at)].filter(Boolean).join(' · ')
}

export function OrderDocumentRow({ orderId, document }: { orderId: string; document: OrderDocument }) {
  const { t } = useTranslation('workshop')
  const { actions, access } = useRowActions()
  const [open, remove, restore] = actions
  const { mutateAsync: deleteDocument, isPending: deleting } = useDeleteOrderDocument(orderId)
  const { mutateAsync: restoreDocument, isPending: restoring } = useRestoreOrderDocument(orderId)
  const { mutateAsync: setCategory } = useSetOrderDocumentCategory(orderId)
  const context: OrderDocumentRowContext = {
    open: () =>
      void attempt(async () => triggerBlobDownload(await fetchOrderDocument(orderId, document.id), document.fileName), t('orderDocuments.openFailed')),
    remove: () => void attempt(() => deleteDocument(document.id), t('orderDocuments.deleteFailed')),
    restore: () => void attempt(() => restoreDocument(document.id), t('orderDocuments.restoreFailed')),
  }
  const buttonProps = { record: document, runContext: context, access, variant: 'ghost', size: 'sm', className: BUTTON } as const

  if (document.deletedAt) {
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="order-document-deleted">
        <div className="min-w-0 flex-1 basis-48 text-muted-foreground">
          <div className="break-words line-through">{document.fileName}</div>
          <div className="text-xs">{t('orderDocuments.deletedBy', { meta: meta(document.deletedBy, document.deletedAt) })}</div>
        </div>
        <RegistryActionButton action={restore} {...buttonProps} variant="outline" loading={restoring} />
      </li>
    )
  }

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="order-document">
      <div className="min-w-0 flex-1 basis-48">
        <div className="break-words font-medium">{document.fileName}</div>
        <div className="text-xs text-muted-foreground">{meta(document.uploadedBy, document.uploadedAt)}</div>
      </div>
      {can(access, 'workshop.order.update') ? (
        <Select
          value={document.category}
          onValueChange={(category) =>
            void attempt(() => setCategory({ id: document.id, category: category as OrderDocumentCategory }), t('orderDocuments.categoryFailed'))
          }
        >
          <SelectTrigger className="h-11 w-36 sm:pointer-fine:h-8" aria-label={t('orderDocuments.kind', { name: document.fileName })}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ORDER_DOCUMENT_CATEGORIES.map((category) => (
              <SelectItem key={category} value={category}>
                {t(`orderDocuments.category.${category}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span className="text-muted-foreground">{t(`orderDocuments.category.${document.category}`)}</span>
      )}
      <div className="flex">
        <RegistryActionButton action={open} {...buttonProps} labelClassName="sr-only" iconClassName="mr-0" />
        <RegistryActionButton action={remove} {...buttonProps} labelClassName="sr-only" iconClassName="mr-0" loading={deleting} />
      </div>
    </li>
  )
}

/** A picture from the intake or a task. It belongs there, so it can only be opened here. */
export function OrderPhotoRow({ orderId, photo }: { orderId: string; photo: OrderPhoto }) {
  const { t } = useTranslation('workshop')
  const { actions, access } = useRowActions()
  const [open] = actions
  const source = photo.source === 'CHECK_IN' ? t('orderDocuments.fromCheckIn') : (photo.taskTitle ?? t('orderDocuments.fromTask'))
  const name = `${t('orderDocuments.category.PHOTO')} · ${source}`
  const context: OrderDocumentRowContext = {
    open: () =>
      void attempt(async () => triggerBlobDownload(await fetchOrderPhoto(orderId, photo.id), `${photo.id}.${photo.mimeType.split('/')[1]}`), t('orderDocuments.openFailed')),
    remove: () => undefined,
    restore: () => undefined,
  }
  return (
    <li className="flex items-center gap-3 py-2" data-testid="order-photo">
      <div className="min-w-0 flex-1">
        <div className="break-words font-medium">{name}</div>
        <div className="text-xs text-muted-foreground">{meta(photo.uploadedBy, photo.uploadedAt)}</div>
      </div>
      <RegistryActionButton action={open} record={photo} runContext={context} access={access} variant="ghost" size="sm" className={BUTTON} labelClassName="sr-only" iconClassName="mr-0" />
    </li>
  )
}
