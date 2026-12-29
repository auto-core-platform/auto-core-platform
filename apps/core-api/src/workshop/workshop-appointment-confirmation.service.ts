import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  WorkshopOrderStatus,
  type Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopAppointmentConfirmationDto } from './dto/workshop-appointment-confirmation.dto.js';
import { buildAppointmentConfirmationEmail } from './workshop-appointment-confirmation-email.js';
import { effectiveBringAt } from './workshop-bring-time.js';
import { wakeUpAfterCommit } from './workshop-estimate-email-queue.js';
import {
  assertBackOfficeRole,
  resolveActorUserId,
  resolveEstimateScope,
} from './workshop-estimate-scope.js';

const CONFIRMATION_SELECT = {
  id: true,
  order_number: true,
  status: true,
  scheduled_start_at: true,
  bring_at: true,
  key_drop: true,
  pickup_promised_at: true,
  car_with_customer_since: true,
  customer: {
    select: {
      id: true,
      contact_email_ok: true,
      email: true,
      preferred_language: true,
      first_name: true,
      last_name: true,
      type: true,
      company_name: true,
      salutation: true,
      title: true,
      title_suffix: true,
      letter_salutation: true,
    },
  },
  vehicle: { select: { make: true, model: true } },
} as const;

/**
 * Appointment confirmation to the customer of a scheduled order (AUT-2079). The advisor opts in when planning; the mail
 * goes through the outbox with the consent check, so it shows in the order's communication history. One mail per order
 * and appointment time: a repeat for the same time is a no-op, a new time (a reschedule) is a new occurrence.
 */
@Injectable()
export class WorkshopAppointmentConfirmationService {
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

  async send(orderId: string): Promise<WorkshopAppointmentConfirmationDto> {
    assertBackOfficeRole(
      this.tenantContext,
      'Sending an appointment confirmation',
    );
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
    const result = await this.prisma.$transaction((tx) =>
      this.queueInTx(tx, scope, orderId, actorUserId),
    );
    if (result.outboxId) {
      await wakeUpAfterCommit(this.wakeUps, result.outboxId, scope.tenantId);
    }
    return result.dto;
  }

  private async queueInTx(
    tx: Prisma.TransactionClient,
    scope: Scope,
    orderId: string,
    actorUserId: string,
  ): Promise<ConfirmationResult> {
    const order = await findScheduledOrder(tx, scope, orderId);
    const seller = await loadSellerFacts(tx, scope);
    if (!seller) return skipped('SELLER_INCOMPLETE');
    const built = buildAppointmentConfirmationEmail({
      customer: order.customer,
      vehicle: order.vehicle,
      sellerName: seller.name,
      orderNumber: order.order_number,
      startAt: effectiveBringAt(order),
      keyDrop: order.key_drop,
      pickupAt: pickupOfAppointment(order),
      timeZone: seller.timeZone,
      tenantDefaultLocale: seller.locale,
    });
    if (!built.ok) return skipped(built.reason);
    const enqueued = await this.outbox.enqueueInTx(tx, {
      tenantId: scope.tenantId,
      eventType: NotificationEventType.WORKSHOP_APPOINTMENT_CONFIRMATION,
      occurrenceId: `${order.id}:${effectiveBringAt(order).toISOString()}`,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${order.customer!.id}`,
      workshopOrderId: order.id,
      sourceEntityType: 'WorkshopOrder',
      sourceEntityId: order.id,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId: seller.legalEntityId,
      email: built.draft,
      payload: { customer_id: order.customer!.id, actor_user_id: actorUserId },
    });
    if (enqueued.blocked) return skipped('CONSENT_BLOCKED');
    if (enqueued.created) {
      await this.audit.recordTenantMutation(
        {
          entityType: 'NotificationOutbox',
          entityId: enqueued.id,
          action: AuditLogAction.CREATE,
          actorUserId,
          source: 'workshop-appointment-confirmation',
          after: {
            workshop_order_id: order.id,
            event_type: NotificationEventType.WORKSHOP_APPOINTMENT_CONFIRMATION,
          },
        },
        tx,
      );
    }
    return {
      dto: { status: 'QUEUED', skip_reason: null },
      outboxId: enqueued.created ? enqueued.id : null,
    };
  }
}

type Scope = { tenantId: string; siteId: string };

/**
 * AUT-4130: a promise before the confirmed start belongs to an earlier visit (the car left and came back, AUT-4621),
 * so the mail leaves it out.
 */
function pickupOfAppointment(order: {
  pickup_promised_at: Date | null;
  scheduled_start_at: Date;
}): Date | null {
  const pickup = order.pickup_promised_at;
  return pickup && pickup > order.scheduled_start_at ? pickup : null;
}

async function findScheduledOrder(
  tx: Prisma.TransactionClient,
  scope: Scope,
  orderId: string,
) {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
    select: CONFIRMATION_SELECT,
  });
  if (!order) throw new NotFoundException('Workshop order not found');
  // AUT-4621: the next visit of an order whose car is away is an appointment too.
  const isAppointment =
    order.status === WorkshopOrderStatus.SCHEDULED ||
    Boolean(order.car_with_customer_since);
  if (!isAppointment || !order.scheduled_start_at) {
    throw new ConflictException(
      'An appointment confirmation needs a scheduled order with a start time.',
    );
  }
  return { ...order, scheduled_start_at: order.scheduled_start_at };
}

/** Sender name, site time zone and mail language; null when the site has no named legal entity. */
async function loadSellerFacts(tx: Prisma.TransactionClient, scope: Scope) {
  const site = await tx.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId },
    select: {
      timezone: true,
      legal_entity: { select: { id: true, name: true } },
    },
  });
  if (!site || site.legal_entity.name.trim() === '') return null;
  const tenant = await tx.tenant.findFirst({
    where: { id: scope.tenantId },
    select: { default_locale: true },
  });
  return {
    name: site.legal_entity.name,
    legalEntityId: site.legal_entity.id,
    timeZone: site.timezone,
    locale: tenant?.default_locale ?? 'de',
  };
}

type ConfirmationResult = {
  dto: WorkshopAppointmentConfirmationDto;
  outboxId: string | null;
};

function skipped(
  reason: NonNullable<WorkshopAppointmentConfirmationDto['skip_reason']>,
): ConfirmationResult {
  return {
    dto: { status: 'SKIPPED', skip_reason: reason },
    outboxId: null,
  };
}
