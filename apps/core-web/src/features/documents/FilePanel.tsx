import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useOrderDocuments, type OrderDocuments } from '@/api/workshop/order-files'
import { Button } from '@/components/ui/button'
import {
  createOrderDocumentAddActions,
  createOrderDocumentFileActions,
  type OrderDocumentAddContext,
} from '@/features/actions/order-document-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { cn } from '@/lib/utils'
import type { FileArea } from './file-area'
import { documentTarget, photoTarget } from './file-targets'
import { OrderDocumentRow, OrderPhotoRow } from './FileRows'
import { useFileRunners } from './useFileRunners'
import { useFileUploads } from './useFileUploads'

const ACCEPTED = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.heic,.heif'

/** Drop area, file picker and camera. */
function DocumentUploader({ area }: { area: FileArea }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const { uploads, addFiles } = useFileUploads(area.store)

  const actions = useMemo(() => createOrderDocumentAddActions(t, area.permissions), [t, area.permissions])
  const [add, camera] = actions
  const definitions = useMemo(() => [...actions], [actions])
  const record = useMemo(() => ({ id: area.id }), [area.id])
  const context = useMemo<OrderDocumentAddContext>(
    () => ({ pickFiles: () => fileInput.current?.click(), openCamera: () => cameraInput.current?.click() }),
    [],
  )
  usePublishCurrentRecordActions(area.entity, record, definitions, context, access, area.label)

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

function DocumentList({ area, data }: { area: FileArea; data: OrderDocuments }) {
  const { t } = useTranslation('workshop')
  if (data.documents.length === 0 && data.photos.length === 0) {
    return <p className="text-muted-foreground">{t('orderDocuments.empty')}</p>
  }
  return (
    <ul className="divide-y">
      {data.documents.map((document) => (
        <OrderDocumentRow key={document.id} area={area} document={document} />
      ))}
      {data.photos.map((photo) => (
        <OrderPhotoRow key={photo.id} area={area} photo={photo} />
      ))}
    </ul>
  )
}

function DocumentListState({ area, query }: { area: FileArea; query: ReturnType<typeof useOrderDocuments> }) {
  const { t } = useTranslation('workshop')
  if (query.data) return <DocumentList area={area} data={query.data} />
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
function usePublishFileActions(area: FileArea, data: OrderDocuments | undefined) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const { run } = useFileRunners(area.store)
  const definitions = useMemo(() => {
    const documents = data?.documents ?? []
    const live = documents.filter((document) => !document.deletedAt)
    // An order does not delete the files of the vehicle.
    const owned = live.filter((document) => area.entity === 'vehicle' || document.workshopOrderId !== null)
    return createOrderDocumentFileActions(
      t,
      {
        open: [...live.map(documentTarget), ...(data?.photos ?? []).map((photo) => photoTarget(t, photo))],
        remove: owned.map(documentTarget),
        restore: documents.filter((document) => document.deletedAt).map(documentTarget),
      },
      area.permissions,
    )
  }, [t, data, area.entity, area.permissions])
  const record = useMemo(() => ({ id: area.id }), [area.id])
  usePublishCurrentRecordActions(area.entity, record, definitions, run, access, area.label)
}

/** The uploader and the list of one order's or vehicle's files. */
export function FilePanel({ area }: { area: FileArea }) {
  const access = useActionAccess()
  const query = useOrderDocuments(area.store, can(access, area.permissions.read))
  usePublishFileActions(area, query.data)
  return (
    <div className="space-y-3 text-sm">
      {can(access, area.permissions.write) ? <DocumentUploader area={area} /> : null}
      <DocumentListState area={area} query={query} />
    </div>
  )
}
