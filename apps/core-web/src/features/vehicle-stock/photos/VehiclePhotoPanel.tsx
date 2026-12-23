import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useVehicleStockPhotos, type VehicleMediaDto } from '@/api/vehicle-stock-photos'
import type { GlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { useActionAccess } from '@/features/actions/use-action-access'
import { getHttpErrorStatus } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PhotoItemActions } from './PhotoItemActions'
import { PhotoThumbnail } from './PhotoThumbnail'
import { PhotoUploader } from './PhotoUploader'
import { useVehiclePhotoActions } from './use-vehicle-photo-actions'

const NO_PHOTOS: VehicleMediaDto[] = []

type PanelProps = { vehicleId: string; entity: GlobalSearchRecordRef['entity'] }

const DEALER_STOCK_ROLES: readonly string[] = ['USED', 'NEW', 'DEMO']

/** The vehicle file shows the gallery only for dealer stock: customer vehicles have no listing photos. */
export function VehicleFilePhotos({ vehicle }: { vehicle: { id: string; inventory_role?: string | null } }) {
  if (!DEALER_STOCK_ROLES.includes(vehicle.inventory_role ?? '')) return null
  return <VehiclePhotoPanel vehicleId={vehicle.id} entity="vehicle" />
}

/** The photo gallery of a stock vehicle (stock detail and vehicle file). */
export function VehiclePhotoPanel(props: PanelProps) {
  const access = useActionAccess()
  if (!can(access, 'vehicle_stock.photo.read')) return null
  return <PhotoGallery {...props} />
}

function PhotoGallery({ vehicleId, entity }: PanelProps) {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const query = useVehicleStockPhotos(vehicleId)
  const photos = query.data ?? NO_PHOTOS
  const actions = useVehiclePhotoActions({ vehicleId, entity, photos, sortable: true })
  const status = getHttpErrorStatus(query.error)

  // A vehicle of another site has no gallery here.
  if (status === 403 || status === 404) return null

  return (
    <section className="rounded-lg border p-4 space-y-3" data-testid="vehicle-photo-panel">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t('vehiclePhotos.title')}
      </h2>
      <PhotoUploader
        vehicleId={vehicleId}
        actions={actions}
        fileInput={actions.fileInput}
        cameraInput={actions.cameraInput}
      />
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">{t('vehiclePhotos.loadFailed')}</p>
      ) : null}
      {query.isSuccess && photos.length === 0 ? (
        <Empty className="p-4 md:p-4">
          <EmptyDescription>{t('listing.photos.empty')}</EmptyDescription>
        </Empty>
      ) : null}
      {photos.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
          {photos.map((photo, index) => (
            <li key={photo.id} className="space-y-2 rounded border p-2">
              <PhotoThumbnail
                vehicleId={vehicleId}
                photoId={photo.id}
                alt={t('vehiclePhotos.alt', { position: index + 1 })}
                className="aspect-[4/3] w-full"
              />
              {photo.isCover ? <Badge>{t('vehiclePhotos.cover')}</Badge> : null}
              <div className="flex flex-wrap gap-2">
                <PhotoItemActions actions={actions} photoId={photo.id} position={index + 1} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
