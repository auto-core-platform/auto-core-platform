import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  ORDER_DOCUMENT_CATEGORIES,
  useSetOrderDocumentCategory,
  type OrderDocument,
  type OrderDocumentCategory,
  type OrderPhoto,
} from '@/api/workshop/order-files'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createOrderDocumentRowActions, type OrderDocumentRowContext } from '@/features/actions/order-document-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { can } from '@/access/access'
import { formatDateTime } from '@/lib/format'
import type { FileArea } from './file-area'
import { documentTarget, photoName, photoTarget } from './file-targets'
import { attempt, useFileRunners } from './useFileRunners'

const BUTTON = 'min-h-11 min-w-11 sm:pointer-fine:min-h-8'

function useRowActions(area: FileArea) {
  const { t } = useTranslation('workshop')
  const actions = useMemo(() => createOrderDocumentRowActions(t, area.permissions), [t, area.permissions])
  return { actions, access: useActionAccess() }
}

function meta(person: string | null, at: string) {
  return [person, formatDateTime(at)].filter(Boolean).join(' · ')
}

/** Where the file comes from, as seen from this list, and whether it may name a previous holder. */
function FileOrigin({ area, orderId, orderNumber, previousHolder }: { area: FileArea; orderId: string | null; orderNumber: string | null; previousHolder?: boolean }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const atVehicle = area.entity === 'vehicle'
  const orderLabel = t('orderDocuments.order', { number: orderNumber })
  return (
    <>
      {previousHolder ? <Badge variant="outline">{t('orderDocuments.previousHolder')}</Badge> : null}
      {!atVehicle && orderId === null ? <Badge variant="outline">{t('orderDocuments.fromVehicle')}</Badge> : null}
      {atVehicle && orderId !== null ? (
        can(access, 'workshop.order.read') ? (
          <Link to={`/workshop/orders/${orderId}`} className="inline-flex min-h-11 items-center text-xs underline sm:pointer-fine:min-h-6">
            {orderLabel}
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">{orderLabel}</span>
        )
      ) : null}
    </>
  )
}

export function OrderDocumentRow({ area, document }: { area: FileArea; document: OrderDocument }) {
  const { t } = useTranslation('workshop')
  const { actions, access } = useRowActions(area)
  const [open, remove, restore] = actions
  const { run, deleting, restoring } = useFileRunners(area.store)
  const { mutateAsync: setCategory } = useSetOrderDocumentCategory(area.store)
  // An order only reads the files of the vehicle; they are changed there.
  const owned = area.entity === 'vehicle' || document.workshopOrderId !== null
  const editable = owned && can(access, area.permissions.write)
  const context: OrderDocumentRowContext = {
    open: () => run.open(documentTarget(document)),
    remove: () => run.remove(document.id),
    restore: () => run.restore(document.id),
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
        <div className="flex flex-wrap items-center gap-2">
          <FileOrigin area={area} orderId={document.workshopOrderId} orderNumber={document.workshopOrderNumber} previousHolder={document.previousHolder} />
        </div>
      </div>
      {editable ? (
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
        {owned ? <RegistryActionButton action={remove} {...buttonProps} labelClassName="sr-only" iconClassName="mr-0" loading={deleting} /> : null}
      </div>
    </li>
  )
}

/** A picture from the intake or a task. It belongs there, so it can only be opened here. */
export function OrderPhotoRow({ area, photo }: { area: FileArea; photo: OrderPhoto }) {
  const { t } = useTranslation('workshop')
  const { actions, access } = useRowActions(area)
  const [open] = actions
  const { run } = useFileRunners(area.store)
  const name = photoName(t, photo)
  const context: OrderDocumentRowContext = {
    open: () => run.open(photoTarget(t, photo)),
    remove: () => undefined,
    restore: () => undefined,
  }
  return (
    <li className="flex items-center gap-3 py-2" data-testid="order-photo">
      <div className="min-w-0 flex-1">
        <div className="break-words font-medium">{name}</div>
        <div className="text-xs text-muted-foreground">{meta(photo.uploadedBy, photo.uploadedAt)}</div>
        {area.entity === 'vehicle' ? <FileOrigin area={area} orderId={photo.workshopOrderId} orderNumber={photo.workshopOrderNumber} /> : null}
      </div>
      <RegistryActionButton action={open} record={photo} runContext={context} access={access} variant="ghost" size="sm" className={BUTTON} labelClassName="sr-only" iconClassName="mr-0" />
    </li>
  )
}
