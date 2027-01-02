import { VehicleNoticeType, type VehicleNotice } from '@prisma/client';
import type { VehicleNoticeResponseDto } from './dto/vehicle-notice.dto.js';
import { dateToDay } from './vehicle-party-date.util.js';
import { OPEN_DUE_DATE_LIMIT } from './vehicle-party.query.js';
import { DUE_DATE_NOTICE_TYPES } from './vehicle-party.query.js';

export type NoticeRow = VehicleNotice & {
  resolved_workshop_order?: { order_number: string } | null;
};

export const NOTICE_ORDER_SELECT = {
  resolved_workshop_order: { select: { order_number: true } },
} as const;

export function toNoticeResponse(row: NoticeRow): VehicleNoticeResponseDto {
  return {
    id: row.id,
    vehicle_id: row.vehicle_id,
    type: row.type,
    title: row.title,
    body: row.body,
    status: row.status,
    due_date: dateToDay(row.due_date),
    due_mileage: row.due_mileage,
    external_ref: row.external_ref,
    source: row.source,
    resolved_at: row.resolved_at,
    workshop_order_id: row.resolved_workshop_order_id,
    workshop_order_number: row.resolved_workshop_order?.order_number ?? null,
    resolution_reason: row.resolution_reason,
    resolution_note: row.resolution_note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type OpenNoticeSelect = Pick<
  VehicleNotice,
  | 'id'
  | 'type'
  | 'title'
  | 'body'
  | 'due_date'
  | 'due_mileage'
  | 'external_ref'
  | 'source'
  | 'resolved_workshop_order_id'
>;

/**
 * Splits the open notices of a vehicle detail: service schedules keep their own list, every
 * other notice (campaign, recall, remark, warning) becomes an open notice for the intake banner.
 */
export function splitOpenNotices(notices: OpenNoticeSelect[]) {
  const open_due_dates = notices
    .filter((notice) => DUE_DATE_NOTICE_TYPES.includes(notice.type))
    .slice(0, OPEN_DUE_DATE_LIMIT)
    .map((notice) => ({
      id: notice.id,
      title: notice.title,
      due_date: dateToDay(notice.due_date),
      due_mileage: notice.due_mileage,
      external_ref: notice.external_ref,
      source: notice.source,
    }));
  const open_notices = notices
    .filter((notice) => !DUE_DATE_NOTICE_TYPES.includes(notice.type))
    .map((notice) => ({
      id: notice.id,
      type: notice.type,
      title: notice.title,
      body: notice.body,
      external_ref: notice.external_ref,
      due_date: dateToDay(notice.due_date),
      source: notice.source,
      workshop_order_id: notice.resolved_workshop_order_id,
    }));
  return { open_due_dates, open_notices };
}
