import {
  NotificationChannel,
  NotificationEventType,
  NotificationOutboxStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  READY_PHONE_AUDIT_ENTITY,
  READY_PHONE_AUDIT_SOURCE,
} from './workshop-order-ready.constants.js';
import { loadLastCompletions } from './workshop-capacity.finished.js';

/**
 * When the customer of each order was last told that the car is ready (AUT-3756): a recorded phone call, or a
 * ready email that is queued or accepted. A failed or suppressed email told nobody. A contact from before the
 * latest completion does not count: the order was reopened and finished again since.
 */
export async function loadInformedAtByOrder(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string },
  orderIds: string[],
): Promise<Map<string, Date>> {
  const { tenantId } = scope;
  const informed = new Map<string, Date>();
  if (orderIds.length === 0) return informed;
  const [calls, emails] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: READY_PHONE_AUDIT_ENTITY,
        entity_id: { in: orderIds },
        source: READY_PHONE_AUDIT_SOURCE,
      },
      select: { entity_id: true, occurred_at: true },
    }),
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: { in: orderIds },
        event_type: NotificationEventType.WORKSHOP_ORDER_READY,
        channel: NotificationChannel.EMAIL,
        status: {
          in: [
            NotificationOutboxStatus.PENDING,
            NotificationOutboxStatus.SENDING,
            NotificationOutboxStatus.ACCEPTED,
          ],
        },
      },
      select: { workshop_order_id: true, createdAt: true },
    }),
  ]);
  const rows = [
    ...calls.map((row) => ({ id: row.entity_id, at: row.occurred_at })),
    ...emails.map((row) => ({
      id: row.workshop_order_id,
      at: row.createdAt,
    })),
  ];
  for (const { id, at } of rows) {
    const known = id ? informed.get(id) : undefined;
    if (id && (!known || at > known)) informed.set(id, at);
  }
  await dropOutdated(prisma, scope, informed);
  return informed;
}

/** Removes the contacts that are older than the order's latest completion. */
async function dropOutdated(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string },
  informed: Map<string, Date>,
): Promise<void> {
  if (informed.size === 0) return;
  // Only a completion after a contact can outdate it, so older events need no look.
  const oldest = new Date(
    Math.min(...[...informed.values()].map((at) => at.getTime())),
  );
  const completions = await loadLastCompletions(prisma, {
    ...scope,
    orderIds: [...informed.keys()],
    after: oldest,
  });
  for (const [id, completedAt] of completions) {
    const at = informed.get(id);
    if (at && at < completedAt) informed.delete(id);
  }
}
