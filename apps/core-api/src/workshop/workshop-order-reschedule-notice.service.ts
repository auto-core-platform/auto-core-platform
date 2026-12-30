import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  type Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { wakeUpAfterCommit } from './workshop-estimate-email-queue.js';
import {
  assertBackOfficeRole,
  resolveActorUserId,
  resolveEstimateScope,
} from './workshop-estimate-scope.js';
import type { WorkshopAppointmentMailPreviewDto } from './dto/workshop-appointment-mail-preview.dto.js';
import { buildRescheduleNoticeEmail } from './workshop-reschedule-notice.email.js';
import {
  RESCHEDULE_NOTICE_AUDIT_ENTITY,
  RESCHEDULE_NOTICE_AUDIT_SOURCE,
  RESCHEDULE_NOTICE_EMAIL_AUDIT_SOURCE,
  type RescheduleNoticeDecision,
} from './workshop-reschedule-notice.helpers.js';
import {
  APPOINTMENT_ORDER_SELECT,
  appointmentVisit,
} from './workshop-appointment-mail.load.js';
import { effectiveBringAt } from './workshop-bring-time.js';

const ORDER_SELECT = {
  ...APPOINTMENT_ORDER_SELECT,
  scheduled_end_at: true,
  reschedule_notice_from_start_at: true,
} satisfies Prisma.WorkshopOrderSelect;

type RescheduleOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_SELECT;
}>;

/** What advisors decide after they moved a customer appointment to another time (AUT-2078). */
@Injectable()
export class WorkshopOrderRescheduleNoticeService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(NotificationOutboxService)
    private readonly outbox: NotificationOutboxService,
    @Inject(NotificationCloudTasksService)
    private readonly wakeUps: NotificationCloudTasksService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async record(
    orderId: string,
    decision: RescheduleNoticeDecision,
  ): Promise<void> {
    assertBackOfficeRole(this.tenantContext, 'Recording a reschedule notice');
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    const outboxId = await this.prisma.$transaction(async (tx) => {
      const { order, previousStart, newStart } = await findPendingNotice(
        tx,
        scope,
        orderId,
      );
      const queuedId =
        decision === 'EMAIL'
          ? await this.queueEmail(tx, {
              scope,
              order,
              previousStart,
              newStart,
              actorUserId,
            })
          : null;
      // The guard on the old marker makes a double click a conflict instead of a second notice.
      const cleared = await tx.workshopOrder.updateMany({
        where: {
          id: orderId,
          tenant_id: scope.tenantId,
          reschedule_notice_from_start_at: previousStart,
        },
        data: { reschedule_notice_from_start_at: null },
      });
      if (cleared.count === 0) {
        throw new ConflictException({
          code: 'RESCHEDULE_NOTICE_NOT_PENDING',
          message: 'The customer was already informed about this appointment.',
        });
      }
      if (decision !== 'EMAIL') {
        await this.audit.recordTenantMutation(
          {
            entityType: RESCHEDULE_NOTICE_AUDIT_ENTITY,
            entityId: orderId,
            action: AuditLogAction.CREATE,
            actorUserId,
            source: RESCHEDULE_NOTICE_AUDIT_SOURCE,
            after: {
              workshop_order_id: orderId,
              decision,
              previous_start_at: previousStart.toISOString(),
              new_start_at: newStart.toISOString(),
            },
          },
          tx,
        );
      }
      return queuedId;
    });
    if (outboxId) {
      await wakeUpAfterCommit(this.wakeUps, outboxId, scope.tenantId);
    }
  }

  /** Subject and text of the pending notice, without queueing or changing anything. */
  async preview(orderId: string): Promise<WorkshopAppointmentMailPreviewDto> {
    assertBackOfficeRole(this.tenantContext, 'Previewing a reschedule notice');
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    return this.prisma.$transaction(async (tx) => {
      const { order, previousStart, newStart } = await findPendingNotice(
        tx,
        scope,
        orderId,
      );
      const { draft } = await buildNoticeInTx(tx, scope, {
        order,
        previousStart,
        newStart,
      });
      return { subject: draft.subject, text: draft.text };
    });
  }

  private async queueEmail(
    tx: Prisma.TransactionClient,
    input: {
      scope: { tenantId: string; siteId: string };
      order: RescheduleOrder;
      previousStart: Date;
      newStart: Date;
      actorUserId: string | null;
    },
  ): Promise<string> {
    const { scope, order, previousStart, newStart, actorUserId } = input;
    const built = await buildNoticeInTx(tx, scope, {
      order,
      previousStart,
      newStart,
    });
    const occurrenceId = randomUUID();
    const enqueued = await this.outbox.enqueueInTx(
      tx,
      {
        tenantId: scope.tenantId,
        eventType: NotificationEventType.WORKSHOP_APPOINTMENT_RESCHEDULED,
        occurrenceId,
        channel: NotificationChannel.EMAIL,
        recipientKind: NotificationRecipientKind.CUSTOMER,
        recipientKey: `customer:${built.customerId}`,
        workshopOrderId: order.id,
        sourceEntityType: 'WorkshopOrder',
        sourceEntityId: order.id,
        consentPurpose: 'ORDER_COMMUNICATION',
        controllerLegalEntityId: built.legalEntityId,
        email: built.draft,
        payload: {
          customer_id: built.customerId,
          ...(actorUserId ? { actor_user_id: actorUserId } : {}),
        },
      },
      new Date(),
    );
    if (enqueued.blocked) {
      throw new UnprocessableEntityException({
        code: 'RESCHEDULE_NOTICE_CONTACT_CONSENT_BLOCKED',
        message:
          'The customer cannot be emailed because contact permission is not granted or has been withdrawn.',
        reason: enqueued.reason ?? null,
      });
    }
    await this.audit.recordTenantMutation(
      {
        entityType: 'NotificationOutbox',
        entityId: enqueued.id,
        action: AuditLogAction.CREATE,
        actorUserId,
        source: RESCHEDULE_NOTICE_EMAIL_AUDIT_SOURCE,
        after: {
          workshop_order_id: order.id,
          event_type: NotificationEventType.WORKSHOP_APPOINTMENT_RESCHEDULED,
          occurrence_id: occurrenceId,
        },
      },
      tx,
    );
    return enqueued.id;
  }
}

/** The order with an open reschedule case; every other state ends here before any write. */
async function findPendingNotice(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string },
  orderId: string,
) {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
    select: ORDER_SELECT,
  });
  if (!order) {
    throw new NotFoundException('Workshop order not found');
  }
  // Only an appointment can still be told about; every other status ends here before any write (AUT-2649).
  if (order.status !== WorkshopOrderStatus.SCHEDULED) {
    throw new ConflictException({
      code: 'RESCHEDULE_NOTICE_NOT_SCHEDULED',
      message: 'The order is no longer a scheduled appointment.',
    });
  }
  const previousStart = order.reschedule_notice_from_start_at;
  if (previousStart === null || order.scheduled_start_at === null) {
    throw new ConflictException({
      code: 'RESCHEDULE_NOTICE_NOT_PENDING',
      message: 'The customer was already informed about this appointment.',
    });
  }
  const newStart = effectiveBringAt({
    bring_at: order.bring_at,
    scheduled_start_at: order.scheduled_start_at,
  });
  return { order, previousStart, newStart };
}

/** The mail exactly as "E-Mail senden" queues it; the preview of the dialog reads it too (AUT-4132). */
async function buildNoticeInTx(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string },
  input: { order: RescheduleOrder; previousStart: Date; newStart: Date },
) {
  const site = await tx.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId },
    select: {
      timezone: true,
      address_street: true,
      address_zip: true,
      address_city: true,
      legal_entity: true,
    },
  });
  const tenant = await tx.tenant.findFirst({
    where: { id: scope.tenantId },
    select: { default_locale: true },
  });
  return buildRescheduleNoticeEmail({
    ...input,
    visit: appointmentVisit(input.order),
    site: { ...site, timezone: site?.timezone ?? 'Europe/Vienna' },
    sellerEntity: site?.legal_entity ?? null,
    tenantDefaultLocale: tenant?.default_locale ?? 'de',
  });
}
