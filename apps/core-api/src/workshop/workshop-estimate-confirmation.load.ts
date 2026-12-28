import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CONFIRMATION_SKIPPED_AUDIT_ENTITY,
  CONFIRMATION_SKIPPED_AUDIT_SOURCE,
} from './workshop-estimate-confirmation.constants.js';
import {
  WORKSHOP_COMMUNICATIONS_LIMIT,
  type ConfirmationRecord,
} from './workshop-order-communications.js';

/** Confirmation mails of the order's approvals, and the approvals that got none (AUT-3882). */
export async function loadEstimateConfirmations(
  prisma: PrismaService,
  tenantId: string,
  orderId: string,
  approvalIds: string[],
): Promise<ConfirmationRecord[]> {
  const [emails, skipped] = await Promise.all([
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        event_type: NotificationEventType.CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED,
        channel: NotificationChannel.EMAIL,
        recipient_kind: NotificationRecipientKind.CUSTOMER,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: {
        id: true,
        status: true,
        createdAt: true,
        source_entity_id: true,
      },
    }),
    approvalIds.length === 0
      ? []
      : prisma.auditLog.findMany({
          where: {
            tenant_id: tenantId,
            entity_type: CONFIRMATION_SKIPPED_AUDIT_ENTITY,
            entity_id: { in: approvalIds },
            source: CONFIRMATION_SKIPPED_AUDIT_SOURCE,
          },
          orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
          take: WORKSHOP_COMMUNICATIONS_LIMIT,
          select: { id: true, occurred_at: true, after: true },
        }),
  ]);
  return [
    ...emails.map((row) => ({
      id: row.id,
      status: row.status,
      occurred_at: row.createdAt,
      version_id: row.source_entity_id,
    })),
    ...skipped.map((row) => ({
      id: row.id,
      status: null,
      occurred_at: row.occurred_at,
      version_id:
        (row.after as { workshop_estimate_version_id?: string } | null)
          ?.workshop_estimate_version_id ?? null,
    })),
  ];
}
