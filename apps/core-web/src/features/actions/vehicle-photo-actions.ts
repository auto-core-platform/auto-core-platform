import type { TFunction } from 'i18next'
import { ArrowLeft, ArrowRight, Camera, ImagePlus, Star, Trash2 } from 'lucide-react'

import { can } from '@/access/access'
import type { PermissionId } from '@/access/permission-ids.generated'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type VehiclePhotoActionRecord = {
  /** The vehicle id. */
  id: string
  /** All photos of the vehicle, in gallery order. */
  photoIds: string[]
  coverId: string | null
  /** False where another list owns the order (the listing editor). */
  sortable: boolean
}

export type VehiclePhotoActionContext = {
  pickFiles: () => void
  openCamera: () => void
  setCover: (photoId: string) => void | Promise<void>
  move: (photoId: string, direction: -1 | 1) => void | Promise<void>
  remove: (photoId: string) => void | Promise<void>
}

type Definition = EntityActionDefinition<VehiclePhotoActionRecord, VehiclePhotoActionContext>
type Child = EntityActionChild<VehiclePhotoActionRecord, VehiclePhotoActionContext>
/** Keeps the destructive/confirm union of a child intact. */
type ChildBody = Child extends infer Each ? (Each extends Child ? Omit<Each, 'id'> : never) : never

export function photoActionChildId(parentId: string, photoId: string): string {
  return `${parentId}.${sanitizeActionIdSegment(photoId)}`
}

function perPhoto(
  id: string,
  label: string,
  icon: Definition['icon'],
  permission: PermissionId,
  child: (photoId: string, position: number) => ChildBody,
  isEnabled: (record: VehiclePhotoActionRecord) => boolean,
): Definition {
  return {
    id,
    kind: 'run',
    label,
    icon,
    isAllowed: (access) => can(access, permission),
    isEnabled,
    children: (record) =>
      record.photoIds.map((photoId, index) => ({
        ...child(photoId, index + 1),
        id: photoActionChildId(id, photoId),
      })),
    run: () => undefined,
  }
}

function moveAction(t: TFunction<'vehicleStock'>, direction: -1 | 1): Definition {
  const earlier = direction < 0
  return perPhoto(
    earlier ? ENTITY_ACTION_IDS.vehiclePhotoMoveEarlier : ENTITY_ACTION_IDS.vehiclePhotoMoveLater,
    t(earlier ? 'vehiclePhotos.moveEarlier' : 'vehiclePhotos.moveLater'),
    earlier ? ArrowLeft : ArrowRight,
    'vehicle_stock.photo.reorder',
    (photoId, position) => ({
      label: t(earlier ? 'vehiclePhotos.moveEarlierA11y' : 'vehiclePhotos.moveLaterA11y', { position }),
      isEnabled: (record) => {
        const target = record.photoIds.indexOf(photoId) + direction
        return target >= 0 && target < record.photoIds.length
      },
      run: (_record, { move }) => move(photoId, direction),
    }),
    (record) => record.sortable && record.photoIds.length > 1,
  )
}

export function createVehiclePhotoActions(t: TFunction<'vehicleStock'>) {
  const upload: Definition = {
    id: ENTITY_ACTION_IDS.vehiclePhotoUpload,
    kind: 'run',
    label: t('vehiclePhotos.choose'),
    icon: ImagePlus,
    isAllowed: (access) => can(access, 'vehicle_stock.photo.upload'),
    isEnabled: () => true,
    run: (_record, { pickFiles }) => pickFiles(),
  }
  const camera: Definition = {
    ...upload,
    id: ENTITY_ACTION_IDS.vehiclePhotoCamera,
    label: t('vehiclePhotos.camera'),
    icon: Camera,
    run: (_record, { openCamera }) => openCamera(),
  }
  const setCover = perPhoto(
    ENTITY_ACTION_IDS.vehiclePhotoSetCover,
    t('vehiclePhotos.setCover'),
    Star,
    'vehicle_stock.photo.cover',
    (photoId, position) => ({
      label: t('vehiclePhotos.setCoverA11y', { position }),
      isEnabled: (record) => record.coverId !== photoId,
      run: (_record, { setCover: run }) => run(photoId),
    }),
    (record) => record.photoIds.length > 0,
  )
  const remove = perPhoto(
    ENTITY_ACTION_IDS.vehiclePhotoDelete,
    t('vehiclePhotos.delete'),
    Trash2,
    'vehicle_stock.photo.delete',
    (photoId, position) => ({
      label: t('vehiclePhotos.deleteA11y', { position }),
      destructive: true as const,
      confirm: {
        title: t('vehiclePhotos.deleteTitle'),
        description: t('vehiclePhotos.deleteDescription'),
        confirmLabel: t('vehiclePhotos.delete'),
      },
      run: (_record, { remove: run }) => run(photoId),
    }),
    (record) => record.photoIds.length > 0,
  )
  return {
    upload,
    camera,
    setCover,
    moveEarlier: moveAction(t, -1),
    moveLater: moveAction(t, 1),
    remove,
  }
}
