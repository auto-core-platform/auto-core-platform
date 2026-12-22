import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { VehicleMediaDto } from '@/api/vehicle-stock-photos'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { RegistryActionByIdButton, type RegistryActionByIdButtonProps } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  listingActionChildId,
  type VehicleListingActionContext,
  type VehicleListingActionRecord,
} from '@/features/actions/vehicle-listing-actions'
import { PhotoItemActions } from './PhotoItemActions'
import { PhotoThumbnail } from './PhotoThumbnail'
import { PhotoUploader } from './PhotoUploader'
import { useVehiclePhotoActions, type VehiclePhotoChangeHandlers } from './use-vehicle-photo-actions'

type ListingActions = Pick<
  RegistryActionByIdButtonProps<VehicleListingActionRecord, VehicleListingActionContext>,
  'definitions' | 'record' | 'runContext' | 'access'
>

/** The photos of the listing editor: upload, listing order and selection, cover and delete. */
export function ListingPhotoSection({
  vehicleId,
  photos,
  listed,
  excluded,
  listingActions,
  onUploaded,
  handlers,
  issues,
}: {
  vehicleId: string
  photos: VehicleMediaDto[]
  listed: VehicleMediaDto[]
  excluded: VehicleMediaDto[]
  listingActions: ListingActions
  onUploaded: (photo: VehicleMediaDto) => void
  handlers: VehiclePhotoChangeHandlers
  issues: ReactNode
}) {
  const { t } = useTranslation('vehicleStock')
  // The first listing photo is the cover, also while the new order is still being saved.
  const coverId = listed[0]?.id
  const shown = useMemo(
    () => (coverId ? photos.map((photo) => ({ ...photo, isCover: photo.id === coverId })) : photos),
    [coverId, photos],
  )
  const actions = useVehiclePhotoActions({
    vehicleId,
    entity: 'vehicle_listing',
    photos: shown,
    sortable: false,
    handlers,
  })
  const positionOf = (photoId: string) => photos.findIndex((photo) => photo.id === photoId) + 1
  const listingButton = { ...listingActions, size: 'sm' as const, showIcon: false, className: 'min-h-11' }

  const row = (photo: VehicleMediaDto, label: string, buttons: ReactNode, dashed: boolean) => (
    <li
      key={photo.id}
      className={`flex flex-wrap items-center gap-2 rounded border p-2 ${dashed ? 'border-dashed' : ''}`}
    >
      <PhotoThumbnail
        vehicleId={vehicleId}
        photoId={photo.id}
        alt={t('vehiclePhotos.alt', { position: positionOf(photo.id) })}
        className="h-14 w-20"
      />
      <div className="mr-auto flex items-center gap-2 text-sm">
        <span className="font-medium">{label}</span>
        {(coverId ? photo.id === coverId : photo.isCover) ? <Badge>{t('vehiclePhotos.cover')}</Badge> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {buttons}
        <PhotoItemActions actions={actions} photoId={photo.id} position={positionOf(photo.id)} />
      </div>
    </li>
  )

  return (
    <section className="rounded-lg border p-4 space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t('listing.sections.photos')}
      </h2>
      <p className="text-xs text-muted-foreground">{t('listing.sections.photosHint')}</p>
      {issues}
      <PhotoUploader
        vehicleId={vehicleId}
        actions={actions}
        fileInput={actions.fileInput}
        cameraInput={actions.cameraInput}
        onUploaded={onUploaded}
      />
      {photos.length === 0 ? (
        <Empty className="p-4 md:p-4">
          <EmptyDescription>{t('listing.photos.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <ul className="space-y-2">
          {listed.map((photo, index) =>
            row(
              photo,
              `#${index + 1}`,
              <>
                <RegistryActionByIdButton
                  {...listingButton}
                  actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingMovePhotoUp, photo.id)}
                  whenUnavailable="disable"
                  label={t('listing.photos.moveUp')}
                  aria-label={t('listing.photos.moveUpA11y', { position: index + 1 })}
                />
                <RegistryActionByIdButton
                  {...listingButton}
                  actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingMovePhotoDown, photo.id)}
                  whenUnavailable="disable"
                  label={t('listing.photos.moveDown')}
                  aria-label={t('listing.photos.moveDownA11y', { position: index + 1 })}
                />
                <RegistryActionByIdButton
                  {...listingButton}
                  actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingExcludePhoto, photo.id)}
                  variant="secondary"
                  label={t('listing.photos.exclude')}
                  aria-label={t('listing.photos.exclude')}
                />
              </>,
              false,
            ),
          )}
          {excluded.map((photo) =>
            row(
              photo,
              '—',
              <RegistryActionByIdButton
                {...listingButton}
                actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingIncludePhoto, photo.id)}
                label={t('listing.photos.include')}
                aria-label={t('listing.photos.include')}
              />,
              true,
            ),
          )}
        </ul>
      )}
    </section>
  )
}
