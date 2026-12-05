import type { TFunction } from 'i18next'
import type { VehicleNotice } from '@/api/vehicle-notices'
import { canManageVehicleParties, canOpenVehicle } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type VehicleNoticeActionContext = {
  onAdd: () => void
  onEdit: (notice: VehicleNotice) => void
  onResolve: (notice: VehicleNotice, status: 'DONE' | 'DISMISSED') => void
}

export type OpenCampaignsPagerContext = { onPage: (delta: -1 | 1) => void }

type AddAction = EntityActionDefinition<null, VehicleNoticeActionContext>
type NoticeAction = EntityActionDefinition<VehicleNotice, VehicleNoticeActionContext>
type PagerAction = EntityActionDefinition<null, OpenCampaignsPagerContext>

/** Actions on the notices panel of the vehicle detail page. */
export function createVehicleNoticeActions(t: TFunction<'vehicles'>) {
  const add = {
    id: ids.vehicleNoticeAdd,
    kind: 'run',
    label: t('notices.add'),
    isAllowedForRole: canManageVehicleParties,
    isEnabled: () => true,
    run: (_none, { onAdd }) => onAdd(),
  } satisfies AddAction
  const edit = {
    id: ids.vehicleNoticeEdit,
    kind: 'run',
    label: t('notices.edit'),
    isAllowedForRole: canManageVehicleParties,
    isEnabled: (notice) => notice.status === 'OPEN' && (notice.type === 'REMARK' || notice.type === 'WARNING'),
    run: (notice, { onEdit }) => onEdit(notice),
  } satisfies NoticeAction
  const markDone = {
    id: ids.vehicleNoticeMarkDone,
    kind: 'run',
    label: t('notices.markDone'),
    isAllowedForRole: canManageVehicleParties,
    isEnabled: (notice) => notice.status === 'OPEN' && (notice.type === 'CAMPAIGN' || notice.type === 'RECALL'),
    run: (notice, { onResolve }) => onResolve(notice, 'DONE'),
  } satisfies NoticeAction
  const dismiss = {
    id: ids.vehicleNoticeDismiss,
    kind: 'run',
    label: t('notices.dismiss'),
    isAllowedForRole: canManageVehicleParties,
    isEnabled: (notice) => notice.status === 'OPEN',
    run: (notice, { onResolve }) => onResolve(notice, 'DISMISSED'),
  } satisfies NoticeAction
  return { add, edit, markDone, dismiss }
}

/** Paging actions of the "Offene Aktionen" list. */
export function createOpenCampaignsPagerActions(t: TFunction<'vehicles'>) {
  const previous = {
    id: ids.vehicleOpenCampaignsPrevious,
    kind: 'run',
    label: t('openCampaigns.previous'),
    isAllowedForRole: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { onPage }) => onPage(-1),
  } satisfies PagerAction
  const next = {
    id: ids.vehicleOpenCampaignsNext,
    kind: 'run',
    label: t('openCampaigns.next'),
    isAllowedForRole: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { onPage }) => onPage(1),
  } satisfies PagerAction
  return { previous, next }
}
