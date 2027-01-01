import { useQuery } from '@tanstack/react-query'
import { ImageOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { ClaimDocument } from '@/api/warranty-claim-documents'
import { fetchOrderPhoto, orderFileStore, useOrderDocuments, type OrderPhoto } from '@/api/workshop/order-files'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { blobToDataUrl } from '@/lib/blob-to-data-url'
import { formatDateTime } from '@/lib/format'

/** The image route needs the auth headers, so the picture is fetched and shown as a data URL. */
function PhotoPreview({ orderId, photoId }: { orderId: string; photoId: string }) {
  const { data, isError } = useQuery({
    queryKey: ['warranty-claims', 'photo-preview', orderId, photoId],
    queryFn: async () => blobToDataUrl(await fetchOrderPhoto(orderFileStore(orderId), photoId)),
    staleTime: Infinity,
  })
  if (data) return <img src={data} alt="" className="aspect-[4/3] w-full rounded bg-muted object-cover" />
  return (
    <span className="flex aspect-[4/3] w-full items-center justify-center rounded bg-muted">
      {isError ? <ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : null}
    </span>
  )
}

type ClaimPhotoPickerProps = {
  orderId: string
  documents: ClaimDocument[]
  pending: ReadonlySet<string>
  onToggle: (photoId: string, selected: ClaimDocument | undefined) => void
}

function PhotoChoice({
  orderId,
  photo,
  selected,
  busy,
  onToggle,
}: Pick<ClaimPhotoPickerProps, 'orderId' | 'onToggle'> & {
  photo: OrderPhoto
  selected: ClaimDocument | undefined
  busy: boolean
}) {
  const { t } = useTranslation('workshop')
  const source =
    photo.source === 'CHECK_IN'
      ? t('warranty.documents.photoCheckIn')
      : (photo.taskTitle ?? t('warranty.documents.photoTask'))
  const id = `warranty-photo-${photo.id}`

  return (
    <li>
      <label htmlFor={id} className="block cursor-pointer space-y-1 rounded-md border p-2">
        <PhotoPreview orderId={orderId} photoId={photo.id} />
        <span className="flex min-h-11 items-start gap-2 text-sm">
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={Boolean(selected)}
            disabled={busy || selected?.removable === false}
            onCheckedChange={() => onToggle(photo.id, selected)}
          />
          <span className="min-w-0">
            <span className="block break-words font-medium">{source}</span>
            <span className="block text-xs text-muted-foreground">{formatDateTime(photo.uploadedAt)}</span>
          </span>
        </span>
      </label>
    </li>
  )
}

/** The photos of the order; ticked ones belong to the claim. */
export function ClaimPhotoPicker({ orderId, documents, pending, onToggle }: ClaimPhotoPickerProps) {
  const { t } = useTranslation('workshop')
  const query = useOrderDocuments(orderFileStore(orderId), true)
  const photos = query.data?.photos ?? []

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t('warranty.documents.photos')}</legend>
      {query.isPending ? <p className="text-sm text-muted-foreground">{t('warranty.documents.loading')}</p> : null}
      {query.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          {t('warranty.documents.photosFailed')}
          <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
            {t('warranty.documents.retry')}
          </Button>
        </div>
      ) : null}
      {query.data && photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('warranty.documents.noPhotos')}</p>
      ) : null}
      {photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {photos.map((photo) => (
            <PhotoChoice
              key={photo.id}
              orderId={orderId}
              photo={photo}
              selected={documents.find((document) => document.sourceMediaId === photo.id)}
              busy={pending.has(photo.id)}
              onToggle={onToggle}
            />
          ))}
        </ul>
      ) : null}
    </fieldset>
  )
}
