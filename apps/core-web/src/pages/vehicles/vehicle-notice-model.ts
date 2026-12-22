import { translateEnum } from '@/lib/i18n/enum-labels'
import type { VehicleNotice } from '@/api/vehicle-notices'
import type { NoticeResolveConfirm } from './NoticeResolveDialog'

export { canManageVehicleParties as canManageVehicleNotices } from '@/features/actions/action-role-predicates'

export type VehicleNoticeType = VehicleNotice['type']

/** Manufacturer actions, entered with code and due date. */
export const CAMPAIGN_NOTICE_TYPES = ['RECALL', 'CAMPAIGN'] as const
export type CampaignNoticeType = (typeof CAMPAIGN_NOTICE_TYPES)[number]

/** Free-text notices of the notice dialog. */
export const MANUAL_NOTICE_TYPES = ['REMARK', 'WARNING'] as const
export type ManualNoticeType = (typeof MANUAL_NOTICE_TYPES)[number]

const INTAKE_WARNING_TYPES: readonly VehicleNoticeType[] = ['CAMPAIGN', 'RECALL', 'WARNING']

export function formatVehicleNoticeType(type: VehicleNoticeType): string {
  return translateEnum('vehicleNoticeType', type)
}

export function isOpenNotice(notice: Pick<VehicleNotice, 'status'>): boolean {
  return notice.status === 'OPEN'
}

/** The notices the intake banner shows: open campaigns, recalls and warnings. */
export function selectIntakeNotices<T extends Pick<VehicleNotice, 'type' | 'status'>>(notices: readonly T[]): T[] {
  return notices.filter((notice) => isOpenNotice(notice) && INTAKE_WARNING_TYPES.includes(notice.type))
}

/** Open campaigns and recalls: what the stock list counts (same filter as the backend `open_notice_count`). */
export function selectOpenRecalls<T extends Pick<VehicleNotice, 'type' | 'status'>>(notices: readonly T[]): T[] {
  return notices.filter(canAddNoticeTask)
}

/** Campaigns and recalls can become a task on the order. */
export function canAddNoticeTask(notice: Pick<VehicleNotice, 'type' | 'status'>): boolean {
  return isOpenNotice(notice) && (notice.type === 'CAMPAIGN' || notice.type === 'RECALL')
}

export function isEditableNotice(notice: Pick<VehicleNotice, 'type' | 'status'>): boolean {
  return isOpenNotice(notice) && (notice.type === 'REMARK' || notice.type === 'WARNING')
}

/** Open campaigns and recalls not yet planned on an order, as targets of the "add campaign task" action. */
export function selectNoticeTargets(
  notices: readonly Pick<VehicleNotice, 'id' | 'type' | 'status' | 'title' | 'external_ref' | 'workshop_order_id'>[],
): { id: string; label: string }[] {
  return notices
    .filter((notice) => canAddNoticeTask(notice) && !notice.workshop_order_id)
    .map((notice) => ({
      id: notice.id,
      label: [formatVehicleNoticeType(notice.type), notice.external_ref, notice.title].filter(Boolean).join(' '),
    }))
}

/** DISMISSED never links an order; DONE sends the chosen order (null = none) and, without one, the reason. */
export function buildResolveBody(status: 'DONE' | 'DISMISSED', { orderId, reason, note }: NoticeResolveConfirm) {
  return {
    status,
    ...(status === 'DONE' ? { workshop_order_id: orderId } : {}),
    ...(reason
      ? {
          resolution_reason: reason,
          ...(note ? { resolution_note: note } : {}),
        }
      : {}),
  }
}
