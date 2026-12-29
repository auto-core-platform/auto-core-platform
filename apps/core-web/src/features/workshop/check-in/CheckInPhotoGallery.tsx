import { useMemo } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createCheckInPhotoRemoveAction,
  lineRemoveChildId,
} from '@/features/actions/page-control-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'

type Props = {
  orderId: string
  media: WorkshopCheckInMedia[]
  localPreviewUrls: Record<string, string>
  pendingUploadIds: string[]
  failedUploadIds: string[]
  selectedMediaIds: string[]
  /** Photos a damage marker shows; the others are labelled. */
  assignedMediaIds: Set<string>
  removingMediaIds: string[]
  readOnly: boolean
  onToggle: (mediaId: string) => void
  onRemove: (mediaId: string) => void
}

/** "Remove photo" as one registry action with a child per photo on screen (x buttons and Cmd+K). */
function usePhotoRemoval({
  orderId,
  media,
  readOnly,
  onRemove,
}: Pick<Props, 'orderId' | 'media' | 'readOnly' | 'onRemove'>) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const definitions = useMemo(() => [createCheckInPhotoRemoveAction(t)], [t])
  // Keyed by the ids, so a queue refresh with the same photos does not republish the palette entries.
  const photoIds = readOnly ? '' : media.map((item) => item.id).join(',')
  const record = useMemo(
    () => ({
      id: orderId,
      lines: photoIds ? photoIds.split(',').map((id) => ({ key: id, label: id })) : [],
    }),
    [orderId, photoIds],
  )
  const remove = useStableRun(onRemove)
  const context = useMemo(() => ({ removeLine: remove }), [remove])
  usePublishPageActions(definitions, record, context, access)
  return { definitions, record, context, access }
}

function PhotoThumbnail({ src, pendingUpload }: { src: string | undefined; pendingUpload: boolean }) {
  const { t } = useTranslation('workshop')
  if (src) return <img src={src} alt="" className="h-full w-full object-cover" />
  return (
    <span className="flex h-full items-center justify-center px-1 text-center text-xs text-muted-foreground">
      {pendingUpload ? t('checkIn.media.pendingUpload') : t('checkIn.media.pending')}
    </span>
  )
}

export function CheckInPhotoGallery(props: Props) {
  const { media, localPreviewUrls, pendingUploadIds, failedUploadIds, selectedMediaIds, assignedMediaIds, removingMediaIds, readOnly, onToggle } = props
  const { t } = useTranslation('workshop')
  const removal = usePhotoRemoval(props)
  if (media.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-4" aria-label={t('checkIn.media.galleryAria')}>
      {media.map((item, index) => {
        const selected = selectedMediaIds.includes(item.id)
        const removing = removingMediaIds.includes(item.id)
        return (
          <li key={item.id} className={removing ? 'relative w-28 space-y-1 opacity-50' : 'relative w-28 space-y-1'} aria-busy={removing} data-testid="check-in-photo">
            <button
              type="button"
              className={`h-28 w-28 overflow-hidden rounded-md border-2 ${
                selected ? 'border-primary' : 'border-transparent'
              }`}
              disabled={readOnly || removing}
              onClick={() => onToggle(item.id)}
              aria-pressed={selected}
              aria-label={t('checkIn.media.selectPhoto', { id: item.id.slice(0, 8) })}
            >
              <PhotoThumbnail
                src={localPreviewUrls[item.id] ?? item.preview_url ?? undefined}
                pendingUpload={pendingUploadIds.includes(item.id)}
              />
            </button>
            {!readOnly && (
              <RegistryActionByIdButton
                definitions={removal.definitions}
                actionId={lineRemoveChildId(ENTITY_ACTION_IDS.workOrderRemoveCheckInPhoto, item.id)}
                record={removal.record}
                runContext={removal.context}
                access={removal.access}
                variant="outline"
                disabled={removing}
                size="icon"
                label=""
                icon={X}
                iconClassName="mr-0"
                className="absolute -right-2 -top-2 h-11 w-11 rounded-full bg-background"
                aria-label={t('checkIn.media.removeOption', { index: index + 1 })}
              />
            )}
            {failedUploadIds.includes(item.id) && (
              <span className="block text-xs text-destructive" data-testid="check-in-photo-failed">
                {t('checkIn.media.uploadFailed')}
              </span>
            )}
            {!assignedMediaIds.has(item.id) && (
              <span className="block text-xs text-muted-foreground" data-testid="check-in-photo-unassigned">
                {t('checkIn.media.unassigned')}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
