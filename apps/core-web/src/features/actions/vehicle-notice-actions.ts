import type { TFunction } from 'i18next'
import type { VehicleNotice } from '@/api/vehicle-notices'
import { canManageVehicleParties, canOpenVehicle } from './action-role-predicates'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { openRecordActionDialog, type RecordActionNavigation } from './customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type VehicleNoticeActionContext = {
  onEdit: (notice: VehicleNotice) => void
  onResolve: (notice: VehicleNotice, status: 'DONE' | 'DISMISSED') => void
}

export type OpenCampaignsBulkContext = { onBulkDone: (count: number) => void }

export type OpenCampaignsPagerContext = { onPage: (delta: -1 | 1) => void }

type NoticeAction = EntityActionDefinition<VehicleNotice, VehicleNoticeActionContext>
type BulkAction = EntityActionDefinition<number, OpenCampaignsBulkContext>
type PagerAction = EntityActionDefinition<null, OpenCampaignsPagerContext>

/** Actions on the notices panel of the vehicle detail page. */
export function createVehicleNoticeActions(t: TFunction<'vehicles'>) {
  const edit = {
    id: ids.vehicleNoticeEdit,
    kind: 'run',
    label: t('notices.edit'),
    isAllowed: canManageVehicleParties,
    isEnabled: (notice) => notice.status === 'OPEN' && (notice.type === 'REMARK' || notice.type === 'WARNING'),
    run: (notice, { onEdit }) => onEdit(notice),
  } satisfies NoticeAction
  const markDone = {
    id: ids.vehicleNoticeMarkDone,
    kind: 'run',
    label: t('notices.markDone'),
    isAllowed: canManageVehicleParties,
    isEnabled: (notice) => notice.status === 'OPEN' && (notice.type === 'CAMPAIGN' || notice.type === 'RECALL'),
    run: (notice, { onResolve }) => onResolve(notice, 'DONE'),
  } satisfies NoticeAction
  const dismiss = {
    id: ids.vehicleNoticeDismiss,
    kind: 'run',
    label: t('notices.dismiss'),
    destructive: true,
    confirm: {
      title: t('notices.dismissConfirmTitle'),
      description: t('notices.dismissConfirmDescription'),
      confirmLabel: t('notices.dismiss'),
    },
    isAllowed: canManageVehicleParties,
    isEnabled: (notice) => notice.status === 'OPEN',
    run: (notice, { onResolve }) => onResolve(notice, 'DISMISSED'),
  } satisfies NoticeAction
  return { edit, markDone, dismiss }
}

/** Paging actions of the "Offene Aktionen" list. */
export function createOpenCampaignsPagerActions(t: TFunction<'vehicles'>) {
  const previous = {
    id: ids.vehicleOpenCampaignsPrevious,
    kind: 'run',
    label: t('openCampaigns.previous'),
    isAllowed: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { onPage }) => onPage(-1),
  } satisfies PagerAction
  const next = {
    id: ids.vehicleOpenCampaignsNext,
    kind: 'run',
    label: t('openCampaigns.next'),
    isAllowed: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { onPage }) => onPage(1),
  } satisfies PagerAction
  return { previous, next }
}

/** Bulk "Erledigt" on the selected rows of the "Offene Aktionen" list. */
export function createOpenCampaignsBulkActions(t: TFunction<'vehicles'>) {
  const markDone = {
    id: ids.vehicleOpenCampaignsBulkDone,
    kind: 'run',
    label: t('openCampaigns.bulk.markDone'),
    confirm: (count) => ({
      title: t('openCampaigns.bulk.confirmTitle', { count }),
      description: t('openCampaigns.bulk.confirmDescription'),
      confirmLabel: t('notices.markDone'),
    }),
    isAllowed: canManageVehicleParties,
    isEnabled: (count) => count > 0,
    run: (count, { onBulkDone }) => onBulkDone(count),
  } satisfies BulkAction
  return { markDone }
}

export function vehicleNoticeChildActionId(baseId: string, noticeId: string): string {
  return `${baseId}.${sanitizeActionIdSegment(noticeId)}`
}

type PaletteVehicle = { id: string }
type PaletteAction = EntityActionDefinition<PaletteVehicle, RecordActionNavigation>

function noticePaletteAction(
  base: Pick<NoticeAction, 'id' | 'label' | 'isAllowed' | 'isEnabled'>,
  notices: readonly VehicleNotice[],
): PaletteAction {
  const targets = notices.filter((notice) => base.isEnabled(notice))
  return {
    id: base.id,
    label: base.label,
    kind: 'dialog',
    isAllowed: base.isAllowed,
    isEnabled: () => targets.length > 0,
    children: () =>
      targets.map((notice) => {
        const id = vehicleNoticeChildActionId(base.id, notice.id)
        return {
          id,
          label: notice.external_ref ? `${notice.external_ref} ${notice.title}` : notice.title,
          run: (vehicle, context) =>
            openRecordActionDialog(APP_ROUTE_PATHS.vehicleDetail.replace(':id', vehicle.id), id, context),
        }
      }),
    run: () => undefined,
  }
}

/** Cmd+K parity of the notices panel: edit, mark done and dismiss with one child per open notice. */
export function createVehicleNoticePaletteActions(
  t: TFunction<'vehicles'>,
  notices: readonly VehicleNotice[],
): PaletteAction[] {
  const { edit, markDone, dismiss } = createVehicleNoticeActions(t)
  return [edit, markDone, dismiss].map((action) => noticePaletteAction(action, notices))
}
