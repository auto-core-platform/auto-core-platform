import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { useOrderDocuments, type OrderDocuments } from '@/api/workshop/order-files'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  createOrderDocumentAddActions,
  createOrderDocumentFileActions,
  type OrderDocumentAddContext,
} from '@/features/actions/order-document-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { cn } from '@/lib/utils'
import { useOrderDocumentUploads } from '../hooks/useOrderDocumentUploads'
import { useOrderFileRunners } from '../hooks/useOrderFileRunners'
import { documentTarget, photoTarget } from './order-file-targets'
import { OrderDocumentRow, OrderPhotoRow } from './OrderDocumentRows'

const ACCEPTED = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.heic,.heif'

/** Drop area, file picker and camera of the order's files. */
function DocumentUploader({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const { uploads, addFiles } = useOrderDocumentUploads(order.id)

  const actions = useMemo(() => createOrderDocumentAddActions(t), [t])
  const [add, camera] = actions
  const definitions = useMemo(() => [...actions], [actions])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const context = useMemo<OrderDocumentAddContext>(
    () => ({ pickFiles: () => fileInput.current?.click(), openCamera: () => cameraInput.current?.click() }),
    [],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, order.order_number ?? order.id)

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    void addFiles(Array.from(event.target.files ?? []))
    // The same file can be picked again after a failure.
    event.target.value = ''
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    void addFiles(Array.from(event.dataTransfer.files))
  }
  const buttonProps = { record, runContext: context, access, className: 'min-h-11 sm:pointer-fine:min-h-9' } as const

  return (
    <div className="space-y-2">
      <div
        data-testid="order-document-drop-zone"
        className={cn('flex flex-wrap items-center justify-center gap-2 rounded-lg border-2 border-dashed p-3', dragging && 'border-primary bg-primary/5')}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <span className="text-muted-foreground pointer-coarse:hidden">{t('orderDocuments.dropHint')}</span>
        <RegistryActionButton action={add} {...buttonProps} />
        <RegistryActionButton action={camera} {...buttonProps} className="hidden min-h-11 pointer-coarse:inline-flex" />
      </div>
      <input ref={fileInput} type="file" accept={ACCEPTED} multiple hidden data-testid="order-document-file-input" onChange={onPick} />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden data-testid="order-document-camera-input" onChange={onPick} />
      {uploads.length > 0 ? (
        <ul className="space-y-1" aria-live="polite">
          {uploads.map((upload) => (
            <li key={upload.key} className={cn('break-words', upload.error && 'text-destructive')}>
              {upload.name}: {upload.error ?? t('orderDocuments.uploading')}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function DocumentList({ orderId, data }: { orderId: string; data: OrderDocuments }) {
  const { t } = useTranslation('workshop')
  if (data.documents.length === 0 && data.photos.length === 0) {
    return <p className="text-muted-foreground">{t('orderDocuments.empty')}</p>
  }
  return (
    <ul className="divide-y">
      {data.documents.map((document) => (
        <OrderDocumentRow key={document.id} orderId={orderId} document={document} />
      ))}
      {data.photos.map((photo) => (
        <OrderPhotoRow key={photo.id} orderId={orderId} photo={photo} />
      ))}
    </ul>
  )
}

function DocumentListState({ orderId, query }: { orderId: string; query: ReturnType<typeof useOrderDocuments> }) {
  const { t } = useTranslation('workshop')
  if (query.data) return <DocumentList orderId={orderId} data={query.data} />
  if (!query.isError) return <p className="text-muted-foreground">{t('orderDocuments.loading')}</p>
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
      {t('orderDocuments.loadFailed')}
      <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
        {t('orderDocuments.retry')}
      </Button>
    </div>
  )
}

/** Offers download, delete and undo of the listed files in Cmd+K. */
function usePublishFileActions(order: WorkshopOrder, data: OrderDocuments | undefined) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const { run } = useOrderFileRunners(order.id)
  const definitions = useMemo(() => {
    const documents = data?.documents ?? []
    const live = documents.filter((document) => !document.deletedAt).map(documentTarget)
    return createOrderDocumentFileActions(t, {
      open: [...live, ...(data?.photos ?? []).map((photo) => photoTarget(t, photo))],
      remove: live,
      restore: documents.filter((document) => document.deletedAt).map(documentTarget),
    })
  }, [t, data])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  usePublishCurrentRecordActions('workshop_order', record, definitions, run, access, order.order_number ?? order.id)
}

/** AUT-4038: reports, insurance approvals and photos of an order. Internal; no customer document shows them. */
export function OrderDocumentsCard({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const canRead = can(access, 'workshop.order.read')
  const query = useOrderDocuments(order.id, canRead)
  usePublishFileActions(order, query.data)
  if (!canRead) return null
  return (
    <Card data-testid="order-documents-card">
      <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-3">
        <CardTitle className="text-base">{t('orderDocuments.title')}</CardTitle>
        <Badge variant="secondary">{t('orderDocuments.internal')}</Badge>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {can(access, 'workshop.order.update') ? <DocumentUploader order={order} /> : null}
        <DocumentListState orderId={order.id} query={query} />
      </CardContent>
    </Card>
  )
}
