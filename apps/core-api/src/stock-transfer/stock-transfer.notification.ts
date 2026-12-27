import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  StockTransferReturnReason,
  StockTransferStatus,
} from '@prisma/client';
import type { EnqueueNotificationInput } from '../notifications/notification-outbox.rows.js';

/**
 * The transfer steps that tell someone something (AUT-1682, AUT-3555). A receipt without a difference and without a
 * workshop order, and a cancellation before approval, stay silent.
 */
export type StockTransferNoticeKind =
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SHIPPED'
  | 'CANCELLED'
  | 'DISCREPANCY'
  | 'RECEIVED';

export interface StockTransferNoticeLine {
  sku: string | null;
  name: string | null;
  quantity: string;
}

export interface StockTransferNotice {
  kind: StockTransferNoticeKind;
  /** DISCREPANCY: why, and which parts in which quantity. */
  reason?: StockTransferReturnReason;
  lines?: StockTransferNoticeLine[];
}

const EVENT_BY_KIND: Record<StockTransferNoticeKind, NotificationEventType> = {
  REQUESTED: NotificationEventType.STOCK_TRANSFER_REQUESTED,
  APPROVED: NotificationEventType.STOCK_TRANSFER_APPROVED,
  REJECTED: NotificationEventType.STOCK_TRANSFER_REJECTED,
  SHIPPED: NotificationEventType.STOCK_TRANSFER_SHIPPED,
  CANCELLED: NotificationEventType.STOCK_TRANSFER_CANCELLED,
  DISCREPANCY: NotificationEventType.STOCK_TRANSFER_DISCREPANCY,
  RECEIVED: NotificationEventType.STOCK_TRANSFER_RECEIVED,
};

/** These go to the source site; all others go to the requesting (destination) site. */
const SOURCE_SITE_KINDS: ReadonlySet<StockTransferNoticeKind> = new Set([
  'REQUESTED',
  'CANCELLED',
  'DISCREPANCY',
]);

interface NoticeTransfer {
  id: string;
  transfer_number: string;
  status: StockTransferStatus;
  version: number;
  from_site_id: string;
  to_site_id: string;
  reject_reason: string | null;
  lines: unknown[];
}

/** What a reported return tells the source site: why, and which part in which quantity (AUT-3555). */
export function differenceNotice(
  lines: ReadonlyArray<{
    id: string;
    catalog_item?: { sku: string; name: string } | null;
  }>,
  reported: {
    reason: StockTransferReturnReason;
    lines: ReadonlyArray<{ id: string; returnQty: number }>;
  },
): StockTransferNotice {
  const itemByLine = new Map(lines.map((line) => [line.id, line.catalog_item]));
  return {
    kind: 'DISCREPANCY',
    reason: reported.reason,
    lines: reported.lines.map(({ id, returnQty }) => ({
      sku: itemByLine.get(id)?.sku ?? null,
      name: itemByLine.get(id)?.name ?? null,
      quantity: String(returnQty),
    })),
  };
}

/**
 * In-app notice for the site that has the next move (AUT-1682, AUT-3555). Written in the transaction of the state
 * change; `id:version` is the occurrence, so one step is one notice. The recipient key names the site, so only members
 * of that site (inside the tenant of the row) are addressed. `targetSiteId` overrides the site of the kind: a receipt
 * for a workshop order goes to the site of the order.
 */
export function buildStockTransferNotification(
  tenantId: string,
  notice: StockTransferNotice,
  transfer: NoticeTransfer,
  targetSiteId = SOURCE_SITE_KINDS.has(notice.kind)
    ? transfer.from_site_id
    : transfer.to_site_id,
): EnqueueNotificationInput {
  return {
    tenantId,
    eventType: EVENT_BY_KIND[notice.kind],
    occurrenceId: `${transfer.id}:${transfer.version}`,
    channel: NotificationChannel.IN_APP,
    recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
    recipientKey: `site:${targetSiteId}`,
    sourceEntityType: 'StockTransfer',
    sourceEntityId: transfer.id,
    payload: {
      transferId: transfer.id,
      transferNumber: transfer.transfer_number,
      fromSiteId: transfer.from_site_id,
      toSiteId: transfer.to_site_id,
      targetSiteId,
      lineCount: transfer.lines.length,
      ...(notice.kind === 'REJECTED' && transfer.reject_reason
        ? { reason: transfer.reject_reason }
        : {}),
      ...(notice.reason ? { reason: notice.reason } : {}),
      ...(notice.lines
        ? { lines: notice.lines.map((line) => ({ ...line })) }
        : {}),
    },
  };
}
