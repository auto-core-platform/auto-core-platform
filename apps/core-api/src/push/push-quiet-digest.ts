import {
  NotificationChannel,
  NotificationEventType,
  NotificationOutboxStatus,
  NotificationRecipientKind,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
  type Prisma,
} from '@prisma/client';
import { buildNotificationOutboxRow } from '../notifications/notification-outbox.rows.js';
import { NOTIFICATION_UNSENT_WINDOW_MS } from '../notifications/notification-retry.policy.js';

/**
 * Messages that fall into quiet hours are not lost (AUT-3505): their row is closed as held, and one digest row per
 * user and end of quiet hours is queued for that end. The digest claims the held rows and sends one message for
 * those that are still open.
 */
export const PUSH_HELD_REASON = 'QUIET_HOURS_HELD';

/** The reason a held row carries once a digest took it, so it is told exactly once. */
const claimedReason = (digestId: string) => `QUIET_HOURS_DIGEST:${digestId}`;

export interface DigestHold {
  tenantId: string;
  userId: string;
  until: Date;
  /** The zone whose clock the quiet hours follow; the digest checks them again in it. */
  timeZone: string;
}

/** Queues the digest of this end of quiet hours. Returns its id, or null when it is queued already. */
export async function queueQuietDigest(
  tx: Prisma.TransactionClient,
  hold: DigestHold,
  now: Date,
): Promise<string | null> {
  const row = buildNotificationOutboxRow(
    {
      tenantId: hold.tenantId,
      eventType: NotificationEventType.PUSH_QUIET_DIGEST,
      occurrenceId: hold.until.toISOString(),
      channel: NotificationChannel.PUSH,
      recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
      recipientKey: `user:${hold.userId}`,
      recipientUserId: hold.userId,
      payload: { timeZone: hold.timeZone },
    },
    now,
  );
  const result = await tx.notificationOutbox.createMany({
    data: [{ ...row, next_attempt_at: hold.until }],
    skipDuplicates: true,
  });
  return result.count === 1 ? row.id : null;
}

/** Takes every held row of the user for this digest, also the ones an earlier attempt of it took. */
export async function claimHeldRows(
  db: Prisma.TransactionClient,
  digest: { outboxId: string; tenantId: string; userId: string },
  now: Date,
) {
  const reason = claimedReason(digest.outboxId);
  const scope = {
    tenant_id: digest.tenantId,
    recipient_user_id: digest.userId,
    channel: NotificationChannel.PUSH,
    status: NotificationOutboxStatus.SUPPRESSED,
  };
  await db.notificationOutbox.updateMany({
    where: {
      ...scope,
      suppressed_reason: PUSH_HELD_REASON,
      createdAt: {
        gte: new Date(now.getTime() - NOTIFICATION_UNSENT_WINDOW_MS),
      },
    },
    data: { suppressed_reason: reason },
  });
  return db.notificationOutbox.findMany({
    where: { ...scope, suppressed_reason: reason },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      event_type: true,
      workshop_order_id: true,
      source_entity_id: true,
      payload: true,
    },
  });
}

const CLOSED_ORDER: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
];

const OPEN_PART_LINE: ReadonlyArray<WorkshopPartLineExecutionStatus | null> = [
  null,
  WorkshopPartLineExecutionStatus.REQUESTED,
  WorkshopPartLineExecutionStatus.PENDING_PICK,
];

const STOCK_TRANSFER_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  NotificationEventType.STOCK_TRANSFER_CANCELLED,
  NotificationEventType.STOCK_TRANSFER_DISCREPANCY,
  NotificationEventType.STOCK_TRANSFER_RECEIVED,
]);

/** Whether nothing is left to do about a held message, so the digest leaves it out. */
export async function isSettled(
  db: Prisma.TransactionClient,
  held: {
    tenantId: string;
    eventType: NotificationEventType;
    sourceEntityId: string | null;
    orderStatus: WorkshopOrderStatus | null;
  },
): Promise<boolean> {
  const { tenantId, eventType, sourceEntityId, orderStatus } = held;
  // "Order ready" is about a completed order; it is over once the order is billed or cancelled.
  if (eventType === NotificationEventType.WORKSHOP_ORDER_READY) {
    return (
      orderStatus === WorkshopOrderStatus.INVOICED ||
      orderStatus === WorkshopOrderStatus.CANCELLED
    );
  }
  if (orderStatus && CLOSED_ORDER.includes(orderStatus)) return true;
  // A cancellation, difference or receipt of a stock transfer happened; nothing later takes it back (AUT-3555).
  if (!sourceEntityId || STOCK_TRANSFER_EVENTS.has(eventType)) return false;
  const where = { tenant_id: tenantId, id: sourceEntityId };
  if (eventType === NotificationEventType.WORKSHOP_PART_REQUESTED) {
    const line = await db.workshopTaskLineItem.findFirst({
      where,
      select: { part_execution_status: true },
    });
    return !line || !OPEN_PART_LINE.includes(line.part_execution_status);
  }
  if (eventType === NotificationEventType.CUSTOMER_ESTIMATE_DECIDED) {
    return false;
  }
  const task = await db.workshopTask.findFirst({
    where,
    select: { status: true },
  });
  if (!task) return true;
  return eventType === NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER
    ? task.status !== WorkshopTaskStatus.WAITING_CUSTOMER
    : task.status === WorkshopTaskStatus.DONE;
}
