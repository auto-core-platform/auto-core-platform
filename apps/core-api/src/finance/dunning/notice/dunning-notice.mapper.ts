import type { DunningNoticeDto } from './dunning-notice.dto.js';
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
