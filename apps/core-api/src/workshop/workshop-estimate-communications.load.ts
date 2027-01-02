import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
} from '@prisma/client';
import {
  RESCHEDULE_NOTICE_AUDIT_ENTITY,
  RESCHEDULE_NOTICE_AUDIT_SOURCE,
} from './workshop-reschedule-notice.helpers.js';
import {
  CUSTOMER_CONTACT_AUDIT_SOURCE,
  READY_PHONE_AUDIT_ENTITY,
  READY_PHONE_AUDIT_SOURCE,
} from './workshop-order-ready.constants.js';
import { loadEstimateConfirmations } from './workshop-estimate-confirmation.load.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopOrderCommunicationsResponseDto } from './dto/workshop-order-communications.dto.js';
import {
  buildWorkshopOrderCommunications,
  type ReschedulePhoneRecord,
  WORKSHOP_COMMUNICATIONS_LIMIT,
} from './workshop-order-communications.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import { findOrderInScope } from './workshop-estimate-order-access.js';

function actorName(
  user: { firstName: string | null; lastName: string | null } | null,
): string | null {
  const name = [user?.firstName, user?.lastName]
    .filter((part): part is string => !!part)
    .join(' ');
  return name === '' ? null : name;
}

/** Appointment confirmation mails of the order (AUT-2079), tenant-scoped like the other outbox reads. */
function findAppointmentEmails(
  prisma: PrismaService,
  scope: EstimateScope,
  orderId: string,
) {
  return prisma.notificationOutbox.findMany({
    where: {
      tenant_id: scope.tenantId,
      workshop_order_id: orderId,
      event_type: NotificationEventType.WORKSHOP_APPOINTMENT_CONFIRMATION,
      channel: NotificationChannel.EMAIL,
      recipient_kind: NotificationRecipientKind.CUSTOMER,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: WORKSHOP_COMMUNICATIONS_LIMIT,
    select: { id: true, status: true, createdAt: true },
  });
}

/** Calls recorded from the board and new-pickup-time mails of the order (AUT-3756). */
function findBoardContacts(
  prisma: PrismaService,
  scope: EstimateScope,
  orderId: string,
) {
  return Promise.all([
    prisma.auditLog.findMany({
      where: {
        tenant_id: scope.tenantId,
        entity_type: READY_PHONE_AUDIT_ENTITY,
        entity_id: orderId,
        source: CUSTOMER_CONTACT_AUDIT_SOURCE,
      },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: {
        id: true,
        occurred_at: true,
        actor_user_id: true,
        after: true,
      },
    }),
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        event_type: NotificationEventType.WORKSHOP_PICKUP_DELAYED,
        channel: NotificationChannel.EMAIL,
        recipient_kind: NotificationRecipientKind.CUSTOMER,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: { id: true, status: true, createdAt: true },
    }),
  ]);
}

export async function loadWorkshopOrderCommunications(
  prisma: PrismaService,
  scope: EstimateScope,
  orderId: string,
): Promise<WorkshopOrderCommunicationsResponseDto> {
  await findOrderInScope(prisma, scope, orderId);
  const versions = await prisma.workshopEstimateVersion.findMany({
    where: {
      tenant_id: scope.tenantId,
      estimate: { workshop_order_id: orderId, site_id: scope.siteId },
    },
    select: {
      id: true,
      version: true,
      sent_at: true,
      sent_channel: true,
      sent_by_user: { select: { firstName: true, lastName: true } },
    },
  });
  const versionIds = versions.map((version) => version.id);
  const [
    emails,
    readyEmails,
    appointmentEmails,
    phoneAudits,
    rescheduleEmails,
    rescheduleAudits,
    approvals,
    overrunRecords,
  ] = await Promise.all([
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        event_type: NotificationEventType.CUSTOMER_ESTIMATE_SENT,
        channel: NotificationChannel.EMAIL,
        recipient_kind: NotificationRecipientKind.CUSTOMER,
        source_entity_type: 'WorkshopEstimateVersion',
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
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        event_type: NotificationEventType.WORKSHOP_ORDER_READY,
        channel: NotificationChannel.EMAIL,
        recipient_kind: NotificationRecipientKind.CUSTOMER,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: {
        id: true,
        status: true,
        createdAt: true,
      },
    }),
    findAppointmentEmails(prisma, scope, orderId),
    prisma.auditLog.findMany({
      where: {
        tenant_id: scope.tenantId,
        entity_type: READY_PHONE_AUDIT_ENTITY,
        entity_id: orderId,
        source: READY_PHONE_AUDIT_SOURCE,
      },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: { id: true, occurred_at: true, actor_user_id: true },
    }),
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        event_type: NotificationEventType.WORKSHOP_APPOINTMENT_RESCHEDULED,
        channel: NotificationChannel.EMAIL,
        recipient_kind: NotificationRecipientKind.CUSTOMER,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: { id: true, status: true, createdAt: true },
    }),
    prisma.auditLog.findMany({
      where: {
        tenant_id: scope.tenantId,
        entity_type: RESCHEDULE_NOTICE_AUDIT_ENTITY,
        entity_id: orderId,
        source: RESCHEDULE_NOTICE_AUDIT_SOURCE,
      },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: {
        id: true,
        occurred_at: true,
        actor_user_id: true,
        after: true,
      },
    }),
    versionIds.length === 0
      ? []
      : prisma.workshopEstimateApproval.findMany({
          where: {
            tenant_id: scope.tenantId,
            workshop_estimate_version_id: { in: versionIds },
          },
          orderBy: [{ decided_at: 'desc' }, { id: 'desc' }],
          take: WORKSHOP_COMMUNICATIONS_LIMIT,
          select: {
            id: true,
            workshop_estimate_version_id: true,
            channel: true,
            decision: true,
            decided_at: true,
            typed_full_name: true,
            without_send: true,
            revoked_at: true,
            revoked_by_user: {
              select: { firstName: true, lastName: true },
            },
            distance_contract: {
              where: { tenant_id: scope.tenantId },
              select: { withdrawn_at: true },
            },
          },
        }),
    prisma.workshopEstimateOverrun.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_estimate_version_id: { in: versionIds },
      },
      orderBy: [{ detected_at: 'desc' }, { id: 'desc' }],
      take: WORKSHOP_COMMUNICATIONS_LIMIT,
      select: {
        id: true,
        workshop_estimate_version_id: true,
        detected_at: true,
        notified_at: true,
        notified_channel: true,
      },
    }),
  ]);
  const [contactAudits, pickupDelayEmails] = await findBoardContacts(
    prisma,
    scope,
    orderId,
  );
  const confirmations = await loadEstimateConfirmations(
    prisma,
    scope.tenantId,
    orderId,
    approvals.map((approval) => approval.id),
  );
  const actorIds = [
    ...new Set(
      [...phoneAudits, ...rescheduleAudits, ...contactAudits].flatMap((row) =>
        row.actor_user_id ? [row.actor_user_id] : [],
      ),
    ),
  ];
  const actors =
    actorIds.length === 0
      ? []
      : await prisma.user.findMany({
          where: {
            id: { in: actorIds },
            memberships: { some: { tenant_id: scope.tenantId } },
          },
          select: { id: true, firstName: true, lastName: true },
        });
  const readyPhones = phoneAudits.map((row) => ({
    id: row.id,
    occurred_at: row.occurred_at,
    actor_name: actorName(
      actors.find((u) => u.id === row.actor_user_id) ?? null,
    ),
  }));
  const rescheduleDecisions = rescheduleAudits.flatMap(
    (row): ReschedulePhoneRecord[] => {
      const decision = (row.after as { decision?: unknown } | null)?.decision;
      return decision === 'PHONE' || decision === 'NOT_NEEDED'
        ? [
            {
              id: row.id,
              occurred_at: row.occurred_at,
              decision,
              actor_name: actorName(
                actors.find((u) => u.id === row.actor_user_id) ?? null,
              ),
            },
          ]
        : [];
    },
  );
  const contactAttempts = contactAudits.map((row) => ({
    id: row.id,
    occurred_at: row.occurred_at,
    outcome:
      (row.after as { outcome?: unknown } | null)?.outcome === 'REACHED'
        ? ('REACHED' as const)
        : ('NOT_REACHED' as const),
    actor_name: actorName(
      actors.find((u) => u.id === row.actor_user_id) ?? null,
    ),
  }));
  const versionNumbers = new Map(
    versions.map((version): [string, number] => [version.id, version.version]),
  );
  const sentVersions = versions.flatMap((version) =>
    version.sent_at === null
      ? []
      : [
          {
            id: version.id,
            version: version.version,
            sent_at: version.sent_at,
            sent_channel: version.sent_channel,
            actor_name: actorName(version.sent_by_user),
          },
        ],
  );
  return {
    data: buildWorkshopOrderCommunications({
      sentVersions,
      emails,
      readyEmails,
      appointmentEmails,
      readyPhones,
      rescheduleEmails,
      rescheduleDecisions,
      approvals: approvals.map(({ revoked_by_user, ...approval }) => ({
        ...approval,
        revoked_by_name: actorName(revoked_by_user ?? null),
      })),
      contactAttempts,
      pickupDelayEmails,
      confirmations,
      overrunRecords,
      versionNumbers,
    }),
  };
}
