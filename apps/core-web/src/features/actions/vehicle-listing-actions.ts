import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  EyeOff,
  ImagePlus,
  ListChecks,
  Megaphone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'

import type { VehicleEquipmentAssertion } from '@/api/vehicle-equipment'
import type { ListingDraft } from '@/features/vehicle-stock/listing/listing-draft'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canOpenBackOfficeDetail } from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export const LISTING_EXPORT_ASSERTION_KEYS = [
  'damageFree',
  'metallic',
  'guarantee',
  'jahreswagen',
  'recommendation',
  'demoVehicle',
] as const

export type ListingExportAssertionKey = (typeof LISTING_EXPORT_ASSERTION_KEYS)[number]

export type ListingExportAssertionField =
  | 'export_assertion_damage_free'
  | 'export_assertion_metallic'
  | 'export_assertion_guarantee'
  | 'export_assertion_jahreswagen'
  | 'export_assertion_recommendation'
  | 'export_assertion_demo_vehicle'

export const LISTING_EXPORT_ASSERTION_FIELDS: Record<
  ListingExportAssertionKey,
  ListingExportAssertionField & keyof ListingDraft
> = {
  damageFree: 'export_assertion_damage_free',
  metallic: 'export_assertion_metallic',
  guarantee: 'export_assertion_guarantee',
  jahreswagen: 'export_assertion_jahreswagen',
  recommendation: 'export_assertion_recommendation',
  demoVehicle: 'export_assertion_demo_vehicle',
}

export type ListingAssertionValue = boolean | null

export type VehicleListingActionRecord = {
  /** The vehicle id (the listing editor route param). */
  id: string
  revisionConflict: boolean
  loadFailed: boolean
  createFailed: boolean
  validationFailed: boolean
  /** The photos in the listing, in order. */
  listedPhotoIds: string[]
  /** The photos not in the listing. */
  excludedPhotos: Array<{ id: string; width: number; height: number }>
  equipment: Array<{ id: string; label: string; assertion: VehicleEquipmentAssertion | null }>
  /** The portal channels the editor shows, with their offer state. */
  channels: Array<{ platform: string; active: boolean }>
  assertions: Record<ListingExportAssertionKey, ListingAssertionValue>
}

export type VehicleListingActionContext = {
  navigate: NavigateFunction
  refresh: () => void | Promise<void>
  retryLoad: () => void | Promise<void>
  retryCreate: () => void | Promise<void>
  retryValidation: () => void | Promise<void>
  movePhoto: (photoId: string, direction: -1 | 1) => void
  togglePhoto: (photoId: string) => void
  setEquipment: (optionId: string, assertion: VehicleEquipmentAssertion | null) => void | Promise<void>
  setAssertion: (key: ListingExportAssertionKey, value: ListingAssertionValue) => void
  setChannelActive: (platform: string, active: boolean) => void | Promise<void>
}

export type VehicleListingActionDefinition = EntityActionDefinition<
  VehicleListingActionRecord,
  VehicleListingActionContext
>

type ListingChild = EntityActionChild<VehicleListingActionRecord, VehicleListingActionContext>

export function listingActionChildId(parentId: string, ...segments: string[]): string {
  return [parentId, ...segments.map(sanitizeActionIdSegment)].join('.')
}

/** The three states of a tri-state choice, as child ids and values. */
const ASSERTION_STATES = [
  { segment: 'present', value: true, equipment: 'PRESENT' },
  { segment: 'absent', value: false, equipment: 'ABSENT' },
  { segment: 'unset', value: null, equipment: null },
] as const

function stateLabels(t: TFunction<'vehicleStock'>) {
  return {
    present: t('listing.equipment.present'),
    absent: t('listing.equipment.absent'),
    unset: t('listing.equipment.unset'),
  }
}

function photoChildren(
  t: TFunction<'vehicleStock'>,
  parentId: string,
  direction: -1 | 1,
): (record: VehicleListingActionRecord) => ListingChild[] {
  return (record) =>
    record.listedPhotoIds.map((photoId, index) => ({
      id: listingActionChildId(parentId, photoId),
      label: t(direction < 0 ? 'listing.photos.moveUpA11y' : 'listing.photos.moveDownA11y', {
        position: index + 1,
      }),
      isEnabled: (row: VehicleListingActionRecord) => {
        const at = row.listedPhotoIds.indexOf(photoId)
        const target = at + direction
        return at >= 0 && target >= 0 && target < row.listedPhotoIds.length
      },
      run: (_row: VehicleListingActionRecord, { movePhoto }: VehicleListingActionContext) =>
        movePhoto(photoId, direction),
    }))
}

function equipmentChildren(
  t: TFunction<'vehicleStock'>,
): (record: VehicleListingActionRecord) => ListingChild[] {
  const labels = stateLabels(t)
  return (record) =>
    record.equipment.map((option) => {
      const optionId = listingActionChildId(ENTITY_ACTION_IDS.vehicleListingEquipment, option.id)
      return {
        id: optionId,
        label: option.label,
        children: ASSERTION_STATES.map((state) => ({
          id: `${optionId}.${state.segment}`,
          label: `${option.label}: ${labels[state.segment]}`,
          run: (_row: VehicleListingActionRecord, { setEquipment }: VehicleListingActionContext) =>
            setEquipment(option.id, state.equipment),
        })),
      }
    })
}

function assertionChildren(
  t: TFunction<'vehicleStock'>,
): () => ListingChild[] {
  const labels = stateLabels(t)
  return () =>
    LISTING_EXPORT_ASSERTION_KEYS.map((key) => {
      const label = t(`listing.assertions.${key}`)
      const keyId = listingActionChildId(ENTITY_ACTION_IDS.vehicleListingExportAssertion, key)
      return {
        id: keyId,
        label,
        children: ASSERTION_STATES.map((state) => ({
          id: `${keyId}.${state.segment}`,
          label: `${label}: ${labels[state.segment]}`,
          run: (_row: VehicleListingActionRecord, { setAssertion }: VehicleListingActionContext) =>
            setAssertion(key, state.value),
        })),
      }
    })
}

/** Id of the child that turns one portal channel's offer on or off. */
export function listingChannelActionId(platform: string, active: boolean): string {
  return `${listingActionChildId(ENTITY_ACTION_IDS.vehicleListingChannelActive, platform)}.${active ? 'activate' : 'deactivate'}`
}

function confirmPrompt(t: TFunction<'vehicleStock'>, key: 'excludePhoto' | 'unpublish') {
  if (key === 'excludePhoto') {
    return {
      title: t('listing.confirm.excludePhoto.title'),
      description: t('listing.confirm.excludePhoto.description'),
      confirmLabel: t('listing.confirm.excludePhoto.confirmLabel'),
    }
  }
  return {
    title: t('listing.confirm.unpublish.title'),
    description: t('listing.confirm.unpublish.description'),
    confirmLabel: t('listing.confirm.unpublish.confirmLabel'),
  }
}

function channelChildren(
  t: TFunction<'vehicleStock'>,
): (record: VehicleListingActionRecord) => ListingChild[] {
  const label = t('listing.portals.desiredActive')
  return (record) =>
    record.channels.map((channel) => {
      const platformId = listingActionChildId(ENTITY_ACTION_IDS.vehicleListingChannelActive, channel.platform)
      const name = channel.platform.replace('_', '.')
      return {
        id: platformId,
        label: name,
        children: [
          {
            id: listingChannelActionId(channel.platform, true),
            label: `${name}: ${label} ✓`,
            isEnabled: () => !channel.active,
            run: (_row: VehicleListingActionRecord, { setChannelActive }: VehicleListingActionContext) =>
              setChannelActive(channel.platform, true),
          },
          {
            id: listingChannelActionId(channel.platform, false),
            label: `${name}: ${label} ✗`,
            destructive: true as const,
            confirm: confirmPrompt(t, 'unpublish'),
            isEnabled: () => channel.active,
            run: (_row: VehicleListingActionRecord, { setChannelActive }: VehicleListingActionContext) =>
              setChannelActive(channel.platform, false),
          },
        ],
      }
    })
}

function excludedPhotoChildren(
  t: TFunction<'vehicleStock'>,
): (record: VehicleListingActionRecord) => ListingChild[] {
  return (record) =>
    record.excludedPhotos.map((photo) => ({
      id: listingActionChildId(ENTITY_ACTION_IDS.vehicleListingIncludePhoto, photo.id),
      label: `${photo.width}×${photo.height} · ${t('listing.photos.include')}`,
      run: (_row: VehicleListingActionRecord, { togglePhoto }: VehicleListingActionContext) =>
        togglePhoto(photo.id),
    }))
}

function listedPhotoToggleChildren(
  t: TFunction<'vehicleStock'>,
): (record: VehicleListingActionRecord) => ListingChild[] {
  return (record) =>
    record.listedPhotoIds.map((photoId, index) => ({
      id: listingActionChildId(ENTITY_ACTION_IDS.vehicleListingExcludePhoto, photoId),
      label: `#${index + 1} · ${t('listing.photos.exclude')}`,
      destructive: true as const,
      confirm: confirmPrompt(t, 'excludePhoto'),
      run: (_row: VehicleListingActionRecord, { togglePhoto }: VehicleListingActionContext) =>
        togglePhoto(photoId),
    }))
}

function simpleAction(
  id: string,
  label: string,
  icon: VehicleListingActionDefinition['icon'],
  isEnabled: (record: VehicleListingActionRecord) => boolean,
  run: VehicleListingActionDefinition['run'],
): VehicleListingActionDefinition {
  return {
    id,
    kind: 'run',
    label,
    icon,
    isAllowedForRole: canOpenBackOfficeDetail,
    isEnabled,
    run,
  }
}

function childGroup(
  id: string,
  label: string,
  icon: VehicleListingActionDefinition['icon'],
  children: VehicleListingActionDefinition['children'],
  isEnabled: (record: VehicleListingActionRecord) => boolean = () => true,
): VehicleListingActionDefinition {
  return {
    id,
    kind: 'run',
    label,
    icon,
    isAllowedForRole: canOpenBackOfficeDetail,
    isEnabled,
    children,
    run: () => undefined,
  }
}

export function createVehicleListingActions(t: TFunction<'vehicleStock'>) {
  const back: VehicleListingActionDefinition = {
    id: ENTITY_ACTION_IDS.vehicleListingBack,
    kind: 'navigate',
    label: t('listing.backToStock'),
    icon: ArrowLeft,
    isAllowedForRole: canOpenBackOfficeDetail,
    isEnabled: () => true,
    run: (record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', record.id))
    },
  }

  const refresh = simpleAction(
    ENTITY_ACTION_IDS.vehicleListingRefresh,
    t('listing.revisionConflict.refresh'),
    RefreshCw,
    (record) => record.revisionConflict,
    (_record, { refresh: run }) => run(),
  )
  const retryLoad = simpleAction(
    ENTITY_ACTION_IDS.vehicleListingRetryLoad,
    t('listing.loadError.retry'),
    RefreshCw,
    (record) => record.loadFailed,
    (_record, { retryLoad: run }) => run(),
  )
  const retryCreate = simpleAction(
    ENTITY_ACTION_IDS.vehicleListingRetryCreate,
    t('listing.createError.retry'),
    RefreshCw,
    (record) => record.createFailed,
    (_record, { retryCreate: run }) => run(),
  )
  const retryValidation = simpleAction(
    ENTITY_ACTION_IDS.vehicleListingRetryValidation,
    t('listing.loadError.retry'),
    ShieldCheck,
    (record) => record.validationFailed,
    (_record, { retryValidation: run }) => run(),
  )

  const movePhotoUp = childGroup(
    ENTITY_ACTION_IDS.vehicleListingMovePhotoUp,
    t('listing.photos.moveUp'),
    ArrowUp,
    photoChildren(t, ENTITY_ACTION_IDS.vehicleListingMovePhotoUp, -1),
    (record) => record.listedPhotoIds.length > 1,
  )
  const movePhotoDown = childGroup(
    ENTITY_ACTION_IDS.vehicleListingMovePhotoDown,
    t('listing.photos.moveDown'),
    ArrowDown,
    photoChildren(t, ENTITY_ACTION_IDS.vehicleListingMovePhotoDown, 1),
    (record) => record.listedPhotoIds.length > 1,
  )
  const excludePhoto = childGroup(
    ENTITY_ACTION_IDS.vehicleListingExcludePhoto,
    t('listing.photos.exclude'),
    EyeOff,
    listedPhotoToggleChildren(t),
    (record) => record.listedPhotoIds.length > 0,
  )
  const includePhoto = childGroup(
    ENTITY_ACTION_IDS.vehicleListingIncludePhoto,
    t('listing.photos.include'),
    ImagePlus,
    excludedPhotoChildren(t),
    (record) => record.excludedPhotos.length > 0,
  )
  const equipment = childGroup(
    ENTITY_ACTION_IDS.vehicleListingEquipment,
    t('listing.sections.equipment'),
    ListChecks,
    equipmentChildren(t),
    (record) => record.equipment.length > 0,
  )
  const exportAssertion = childGroup(
    ENTITY_ACTION_IDS.vehicleListingExportAssertion,
    t('listing.sections.exportAssertions'),
    ShieldCheck,
    assertionChildren(t),
  )

  const channelActive = childGroup(
    ENTITY_ACTION_IDS.vehicleListingChannelActive,
    t('listing.portals.desiredActive'),
    Megaphone,
    channelChildren(t),
    (record) => record.channels.length > 0,
  )

  return {
    back,
    refresh,
    retryLoad,
    retryCreate,
    retryValidation,
    movePhotoUp,
    movePhotoDown,
    excludePhoto,
    includePhoto,
    equipment,
    exportAssertion,
    channelActive,
  }
}

export function listVehicleListingActions(
  t: TFunction<'vehicleStock'>,
): VehicleListingActionDefinition[] {
  return Object.values(createVehicleListingActions(t))
}

type ListingAssertionDraft = Partial<Pick<ListingDraft, ListingExportAssertionField>> | null

export function listingAssertionValues(
  draft: ListingAssertionDraft,
): VehicleListingActionRecord['assertions'] {
  const values = {} as VehicleListingActionRecord['assertions']
  for (const key of LISTING_EXPORT_ASSERTION_KEYS) {
    values[key] = draft?.[LISTING_EXPORT_ASSERTION_FIELDS[key]] ?? null
  }
  return values
}
