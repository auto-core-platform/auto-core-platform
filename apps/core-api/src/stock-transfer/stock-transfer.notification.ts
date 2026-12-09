import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  StockTransferStatus,
} from '@prisma/client';
import type { EnqueueNotificationInput } from '../notifications/notification-outbox.rows.js';

/** The transfer steps that tell the other site something (AUT-1682). Receive, return and cancel stay silent. */
export type StockTransferNoticeKind =
  'REQUESTED' | 'APPROVED' | 'REJECTED' | 'SHIPPED';

const EVENT_BY_KIND: Record<StockTransferNoticeKind, NotificationEventType> = {
  REQUESTED: NotificationEventType.STOCK_TRANSFER_REQUESTED,
  APPROVED: NotificationEventType.STOCK_TRANSFER_APPROVED,
  REJECTED: NotificationEventType.STOCK_TRANSFER_REJECTED,
  SHIPPED: NotificationEventType.STOCK_TRANSFER_SHIPPED,
};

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

/**
 * In-app notice for the site that has the next move (AUT-1682): a new request goes to the source site,
 * approval, rejection and shipment go to the requesting (destination) site. Written in the transaction of
 * the state change; `id:version` is the occurrence, so one step is one notice. The recipient key names the
 * site, so only members of that site (inside the tenant of the row) are addressed.
 */
export function buildStockTransferNotification(
  tenantId: string,
  kind: StockTransferNoticeKind,
  transfer: NoticeTransfer,
): EnqueueNotificationInput {
  const targetSiteId =
    kind === 'REQUESTED' ? transfer.from_site_id : transfer.to_site_id;
  return {
    tenantId,
    eventType: EVENT_BY_KIND[kind],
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
      ...(kind === 'REJECTED' && transfer.reject_reason
        ? { reason: transfer.reject_reason }
        : {}),
    },
  };
}
