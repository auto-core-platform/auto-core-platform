import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInPendingPhotos } from './check-in-review-photos'

export type CheckInReviewPhotoSources = {
  media: WorkshopCheckInMedia[]
  localPreviewUrls: Record<string, string>
  pending: CheckInPendingPhotos
}

export function CheckInReviewThumbnails({
  ids,
  label,
  media,
  localPreviewUrls,
  pending,
}: CheckInReviewPhotoSources & { ids: string[]; label: string }) {
  const { t } = useTranslation('workshop')
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {ids.map((id) => {
        const src = localPreviewUrls[id] ?? media.find((entry) => entry.id === id)?.preview_url ?? undefined
        const state = pending[id]
        return (
          <li key={id} className="w-20 space-y-1">
            {src ? (
              <img
                src={src}
                alt={t('checkIn.review.markerPhotoAlt')}
                className="h-20 w-20 rounded-md border object-cover"
              />
            ) : (
              <span className="flex h-20 w-20 items-center justify-center rounded-md border bg-muted px-1 text-center text-xs text-muted-foreground">
                {t('checkIn.review.markerPhotoAttached')}
              </span>
            )}
            {state && (
              <span className="block text-xs text-destructive" data-testid="check-in-review-photo-state">
                {t(`checkIn.review.photoState.${state}`)}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Shown instead of an empty photo list when the server photos could not be loaded. */
export function CheckInReviewMediaAlert({ show, onReload }: { show: boolean; onReload: () => void }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return (
    <div className="flex flex-wrap items-center gap-2" role="alert">
      <p className="text-sm text-destructive">{t('checkIn.media.loadError')}</p>
      <Button data-action-exempt="ui-state" type="button" variant="outline" className="min-h-11" onClick={onReload}>
        {t('checkIn.actions.retry')}
      </Button>
    </div>
  )
}
