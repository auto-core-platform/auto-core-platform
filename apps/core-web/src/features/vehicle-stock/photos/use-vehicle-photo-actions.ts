import { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useDeleteVehiclePhoto,
  useReorderVehiclePhotos,
  useSetVehiclePhotoCover,
  type VehicleMediaDto,
} from '@/api/vehicle-stock-photos'
import type { GlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createVehiclePhotoActions,
  type VehiclePhotoActionContext,
  type VehiclePhotoActionRecord,
} from '@/features/actions/vehicle-photo-actions'
import { getErrorMessage } from '@/lib/error-utils'

export type VehiclePhotoChangeHandlers = {
  onCoverSet?: (photoId: string) => void
  onDeleted?: (photoId: string) => void
}

/** The photo actions of one vehicle: page buttons and Cmd+K run the same definitions. */
export function useVehiclePhotoActions(params: {
  vehicleId: string
  entity: GlobalSearchRecordRef['entity']
  photos: VehicleMediaDto[]
  sortable: boolean
  handlers?: VehiclePhotoChangeHandlers
}) {
  const { vehicleId, entity, photos, sortable, handlers } = params
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { mutateAsync: setCoverRequest } = useSetVehiclePhotoCover(vehicleId)
  const { mutateAsync: reorderRequest } = useReorderVehiclePhotos(vehicleId)
  const { mutateAsync: deleteRequest } = useDeleteVehiclePhoto(vehicleId)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const onCoverSet = handlers?.onCoverSet
  const onDeleted = handlers?.onDeleted

  const definitions = useMemo(() => Object.values(createVehiclePhotoActions(t)), [t])
  const record = useMemo<VehiclePhotoActionRecord>(
    () => ({
      id: vehicleId,
      photoIds: photos.map((photo) => photo.id),
      coverId: photos.find((photo) => photo.isCover)?.id ?? null,
      sortable,
    }),
    [photos, sortable, vehicleId],
  )
  const context = useMemo<VehiclePhotoActionContext>(() => {
    const run = async (request: () => Promise<unknown>, done?: () => void) => {
      try {
        await request()
        done?.()
      } catch (error) {
        toast.error(t('vehiclePhotos.changeFailed'), {
          description: getErrorMessage(error, t('vehiclePhotos.changeFailed')),
        })
      }
    }
    return {
      pickFiles: () => fileInput.current?.click(),
      openCamera: () => cameraInput.current?.click(),
      setCover: (photoId) => run(() => setCoverRequest(photoId), () => onCoverSet?.(photoId)),
      move: (photoId, direction) => {
        const ids = record.photoIds.slice()
        const from = ids.indexOf(photoId)
        ids.splice(from, 1)
        ids.splice(from + direction, 0, photoId)
        return run(() => reorderRequest(ids))
      },
      remove: (photoId) => run(() => deleteRequest(photoId), () => onDeleted?.(photoId)),
    }
  }, [deleteRequest, onCoverSet, onDeleted, record, reorderRequest, setCoverRequest, t])

  usePublishCurrentRecordActions(entity, record, definitions, context, access, t('vehiclePhotos.title'))

  return { definitions, record, runContext: context, access, fileInput, cameraInput }
}

export type VehiclePhotoActionProps = Pick<
  ReturnType<typeof useVehiclePhotoActions>,
  'definitions' | 'record' | 'runContext' | 'access'
>
