import type { TFunction } from 'i18next'

import type { OrderDocument, OrderPhoto } from '@/api/workshop/order-files'
import type { OrderFileTarget } from '@/features/actions/order-document-actions'
import { formatDateTime } from '@/lib/format'

export function photoName(t: TFunction<'workshop'>, photo: OrderPhoto): string {
  const source = photo.source === 'CHECK_IN' ? t('orderDocuments.fromCheckIn') : (photo.taskTitle ?? t('orderDocuments.fromTask'))
  return `${t('orderDocuments.category.PHOTO')} · ${source}`
}

export function documentTarget(document: OrderDocument): OrderFileTarget {
  return { id: document.id, source: 'document', name: document.fileName, downloadName: document.fileName }
}

/** Pictures of one task share their name, so the list in Cmd+K also shows the time. */
export function photoTarget(t: TFunction<'workshop'>, photo: OrderPhoto): OrderFileTarget {
  return {
    id: photo.id,
    source: 'photo',
    name: `${photoName(t, photo)} · ${formatDateTime(photo.uploadedAt)}`,
    downloadName: `${photo.id}.${photo.mimeType.split('/')[1]}`,
  }
}
