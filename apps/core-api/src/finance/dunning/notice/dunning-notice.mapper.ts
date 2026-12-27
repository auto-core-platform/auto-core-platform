import type { DunningSendChannel } from '@prisma/client';
import { customerName } from '../../receivables/receivables-items.js';
import type { DunningNoticeDto } from './dunning-notice.dto.js';
import type {
  DunningNoticeRecordDto,
  DunningNoticeStatus,
} from './dunning-notice-status.dto.js';
import type { DunningNoticeSnapshot } from './dunning-notice.snapshot.js';

/** Built from the stored snapshot only, so a replayed request answers exactly as the first one did. */
export function toNoticeDto(row: {
  id: string;
  customer_id: string;
  retain_until: Date;
  snapshot: unknown;
}): DunningNoticeDto {
  const snapshot = row.snapshot as DunningNoticeSnapshot;
  return {
    id: row.id,
    noticeNumber: snapshot.notice_number,
    customerId: row.customer_id,
    level: snapshot.level,
    noticeDate: snapshot.notice_date,
    newDeadline: snapshot.new_deadline,
    retainUntil: row.retain_until.toISOString().slice(0, 10),
    language: snapshot.language,
    outstandingTotal: snapshot.outstanding_total,
    fee: snapshot.fee,
    total: snapshot.total,
    positions: snapshot.positions.map((position) => ({
      invoiceId: position.invoice_id,
      invoiceNumber: position.invoice_number,
      level: position.level,
      outstanding: position.outstanding,
      fee: position.fee,
    })),
  };
}

export function noticeStatus(row: {
  sent_at: Date | null;
  cancelled_at: Date | null;
}): DunningNoticeStatus {
  if (row.cancelled_at) return 'CANCELLED';
  return row.sent_at ? 'SENT' : 'APPROVED';
}

/** The letter as approved plus where it stands now. */
export function toNoticeRecordDto(
  row: Parameters<typeof toNoticeDto>[0] & {
    sent_at: Date | null;
    sent_channel: DunningSendChannel | null;
    cancelled_at: Date | null;
    cancel_reason: string | null;
  },
): DunningNoticeRecordDto {
  const { customer } = row.snapshot as DunningNoticeSnapshot;
  return {
    ...toNoticeDto(row),
    customerName: customerName(customer),
    status: noticeStatus(row),
    sentAt: row.sent_at?.toISOString() ?? null,
    sentChannel: row.sent_channel,
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    cancelReason: row.cancel_reason,
  };
}
