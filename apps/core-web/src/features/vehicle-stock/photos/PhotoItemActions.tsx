import { useTranslation } from 'react-i18next'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { photoActionChildId } from '@/features/actions/vehicle-photo-actions'
import type { VehiclePhotoActionProps } from './use-vehicle-photo-actions'

/** Cover, sort and delete buttons of one photo; a member without the right sees none of them. */
export function PhotoItemActions({
  actions,
  photoId,
  position,
}: {
  actions: VehiclePhotoActionProps
  photoId: string
  position: number
}) {
  const { t } = useTranslation('vehicleStock')
  const button = { ...actions, size: 'sm' as const, className: 'min-h-11 min-w-11', showIcon: false }
  return (
    <>
      <RegistryActionByIdButton
        {...button}
        actionId={photoActionChildId(ENTITY_ACTION_IDS.vehiclePhotoSetCover, photoId)}
        label={t('vehiclePhotos.setCover')}
        aria-label={t('vehiclePhotos.setCoverA11y', { position })}
      />
      {actions.record.sortable ? (
        <>
          <RegistryActionByIdButton
            {...button}
            actionId={photoActionChildId(ENTITY_ACTION_IDS.vehiclePhotoMoveEarlier, photoId)}
            showIcon
            label=""
            iconClassName="mr-0"
            whenUnavailable="disable"
            aria-label={t('vehiclePhotos.moveEarlierA11y', { position })}
          />
          <RegistryActionByIdButton
            {...button}
            actionId={photoActionChildId(ENTITY_ACTION_IDS.vehiclePhotoMoveLater, photoId)}
            showIcon
            label=""
            iconClassName="mr-0"
            whenUnavailable="disable"
            aria-label={t('vehiclePhotos.moveLaterA11y', { position })}
          />
        </>
      ) : null}
      <RegistryActionByIdButton
        {...button}
        actionId={photoActionChildId(ENTITY_ACTION_IDS.vehiclePhotoDelete, photoId)}
        label={t('vehiclePhotos.delete')}
        aria-label={t('vehiclePhotos.deleteA11y', { position })}
      />
    </>
  )
}
