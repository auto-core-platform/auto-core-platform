import type { TFunction } from 'i18next'
import type { OpenVehicleNoticesResponse, VehicleNotice } from '@/api/vehicle-notices'
import { canManageVehicleNotices, canManageVehicleParties, canOpenBackOfficeDetail, canOpenVehicle } from './action-role-predicates'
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

export type OpenCampaignsResetContext = { onReset: () => void }

type NoticeAction = EntityActionDefinition<VehicleNotice, VehicleNoticeActionContext>
type BulkAction = EntityActionDefinition<number, OpenCampaignsBulkContext>
type PagerAction = EntityActionDefinition<null, OpenCampaignsPagerContext>
type ResetAction = EntityActionDefinition<null, OpenCampaignsResetContext>

export type OpenCampaignsPlanningContext = {
  onAddOne: (row: OpenCampaignPlanningRow) => void
  onSelectAll: () => void
  onAddSelected: () => void
}
type OpenCampaignPlanningRow = OpenVehicleNoticesResponse['data'][number]
type PlanningAction = EntityActionDefinition<OpenCampaignPlanningRow | null, OpenCampaignsPlanningContext>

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
    isEnabled: (notice) => notice.status === 'OPEN' && (notice.type === 'CAMPAIGN' || notice.type === 'RECALL' || notice.type === 'HU_AU_DUE'),
    run: (notice, { onResolve }) => onResolve(notice, 'DONE'),
  } satisfies NoticeAction
  const dismiss = {
    id: ids.vehicleNoticeDismiss,
    kind: 'run',
    label: t('notices.dismiss'),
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

/** "Filter zurücksetzen" in the filtered empty state of the "Offene Aktionen" list. */
export function createOpenCampaignsResetAction(t: TFunction<'vehicles'>) {
  return {
    id: ids.vehicleOpenCampaignsResetFilters,
    kind: 'run',
    label: t('openCampaigns.resetFilters'),
    isAllowed: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { onReset }) => onReset(),
  } satisfies ResetAction
}

type OpenCampaignsFollowUpContext = { onFollowUp: (row: OpenCampaignPlanningRow) => void }

/** "Nachfassen" of one row of the "Offene Aktionen" list. */
export function createOpenCampaignsFollowUpAction(t: TFunction<'vehicles'>) {
  return {
    id: ids.vehicleOpenCampaignsFollowUp,
    kind: 'dialog',
    label: t('followUp.action'),
    isAllowed: canManageVehicleNotices,
    isEnabled: () => true,
    run: (row, { onFollowUp }) => onFollowUp(row),
  } satisfies EntityActionDefinition<OpenCampaignPlanningRow, OpenCampaignsFollowUpContext>
}

/** Bulk "Erledigt" on the selected rows of the "Offene Aktionen" list. */
export function createOpenCampaignsBulkActions(t: TFunction<'vehicles'>) {
  const markDone = {
    id: ids.vehicleOpenCampaignsBulkDone,
    kind: 'run',
    label: t('openCampaigns.bulk.markDone'),
    isAllowed: canManageVehicleParties,
    isEnabled: (count) => count > 0,
    run: (count, { onBulkDone }) => onBulkDone(count),
  } satisfies BulkAction
  return { markDone }
}

/** Quick actions of the "Offene Aktionen" rows that have an open order: add one, select all, add the selection. */
export function createOpenCampaignsPlanningActions(t: TFunction<'vehicles'>) {
  const addToOrder = {
    id: ids.vehicleOpenCampaignsAddToOrder,
    kind: 'run',
    label: t('openCampaigns.addToOrder'),
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (row) => Boolean(row?.open_order) && !row?.workshop_order_id,
    run: (row, { onAddOne }) => {
      if (row) onAddOne(row)
    },
  } satisfies PlanningAction
  const selectAll = {
    id: ids.vehicleOpenCampaignsSelectAll,
    kind: 'run',
    label: t('openCampaigns.selectAll'),
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: () => true,
    run: (_row, { onSelectAll }) => onSelectAll(),
  } satisfies PlanningAction
  const addSelected = {
    id: ids.vehicleOpenCampaignsAddSelected,
    kind: 'run',
    label: t('openCampaigns.addSelected', { count: 0 }),
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: () => true,
    run: (_row, { onAddSelected }) => onAddSelected(),
  } satisfies PlanningAction
  return { addToOrder, selectAll, addSelected }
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
