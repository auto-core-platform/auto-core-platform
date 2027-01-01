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
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { furtherPhonesField } from '../customer/customer-phones.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { evaluateOutboxContactPermission } from '../notifications/notification-outbox-contact-guard.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { EnqueueNotificationInput } from '../notifications/notification-outbox.rows.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';
import type { LegalEntitySellerRecord } from '../site/legal-entity-seller.validation.js';
import type {
  CustomerContactOutcome,
  WorkshopCustomerContactDto,
} from './dto/workshop-customer-contact.dto.js';
import { boardPickupWhere } from './workshop-board-pickup.helpers.js';
import { wakeUpAfterCommit } from './workshop-estimate-email-queue.js';
import {
  assertBackOfficeRole,
  resolveActorUserId,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import { buildWorkshopOrderReadyCustomerEmail } from './workshop-order-ready-customer-email.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import {
  CUSTOMER_CONTACT_AUDIT_SOURCE,
  READY_PHONE_AUDIT_ENTITY,
  READY_PHONE_AUDIT_SOURCE,
} from './workshop-order-ready.constants.js';
import { buildPickupDelayEmail } from './workshop-pickup-delay.email.js';

const OPEN_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

const ORDER_SELECT = {
  id: true,
  order_number: true,
  status: true,
  purpose: true,
  callback_phone: true,
  pickup_promised_at: true,
  customer: {
    select: {
      id: true,
      phone: true,
      further_phones: true,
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
} satisfies Prisma.WorkshopOrderSelect;

type ContactOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_SELECT;
}>;

/** `ready`: the car waits for pickup. `open`: the work is not finished, so only a delay can be announced. */
type ContactStage = 'ready' | 'open';

/** Telling the customer from the workshop board and the order: phone number, email and call outcome (AUT-3756). */
@Injectable()
export class WorkshopOrderCustomerContactService {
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
    @Inject(WorkshopOrderReadyEmailService)
    private readonly readyEmail: WorkshopOrderReadyEmailService,
  ) {}

  async load(orderId: string): Promise<WorkshopCustomerContactDto> {
    const { order, stage, scope } = await this.resolve(orderId);
    const phone =
      (order.customer?.phone ?? order.callback_phone ?? '').trim() || null;
    const prepared = await this.prepareEmail(scope, order, stage);
    return {
      phone,
      ...(order.customer ? furtherPhonesField(order.customer) : {}),
      email: prepared ? prepared.input.email.recipientEmail : null,
      emailKind: prepared?.kind ?? null,
    };
  }

  async record(
    orderId: string,
    outcome: CustomerContactOutcome,
  ): Promise<void> {
    const { order, stage, actorUserId } = await this.resolve(orderId);
    // Reaching the customer about a finished car is the "told by phone" record the order page already knows.
    const ready = stage === 'ready' && outcome === 'REACHED';
    await this.audit.recordTenantMutation({
      entityType: READY_PHONE_AUDIT_ENTITY,
      entityId: order.id,
      action: AuditLogAction.CREATE,
      actorUserId,
      source: ready ? READY_PHONE_AUDIT_SOURCE : CUSTOMER_CONTACT_AUDIT_SOURCE,
      after: { workshop_order_id: order.id, channel: 'PHONE', outcome },
    });
  }

  async sendEmail(orderId: string): Promise<void> {
    const { order, stage, scope, actorUserId } = await this.resolve(orderId);
    if (stage === 'ready') {
      // Same checks, audit and refusal codes as the resend on the order page.
      await this.readyEmail.resend(order.id);
      return;
    }
    const prepared = await this.prepareEmail(scope, order, stage);
    if (!prepared) throw delayEmailBlocked();
    const occurrenceId = randomUUID();
    const outboxId = await this.prisma.$transaction(async (tx) => {
      const enqueued = await this.outbox.enqueueInTx(
        tx,
        { ...prepared.input, occurrenceId },
        new Date(),
      );
      if (enqueued.blocked) throw delayEmailBlocked();
      await this.audit.recordTenantMutation(
        {
          entityType: 'NotificationOutbox',
          entityId: enqueued.id,
          action: AuditLogAction.CREATE,
          actorUserId,
          source: 'workshop-order-pickup-delay-email',
          after: {
            workshop_order_id: order.id,
            event_type: prepared.input.eventType,
            occurrence_id: occurrenceId,
          },
        },
        tx,
      );
      return enqueued.id;
    });
    await wakeUpAfterCommit(this.wakeUps, outboxId, scope.tenantId);
  }

  private async resolve(orderId: string) {
    assertBackOfficeRole(this.tenantContext, 'Contacting the customer');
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
    const where = {
      id: orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    };
    const order = await this.prisma.workshopOrder.findFirst({
      where,
      select: ORDER_SELECT,
    });
    if (!order) {
      throw new NotFoundException('Workshop order not found');
    }
    let stage: ContactStage = 'open';
    if (!OPEN_STATUSES.includes(order.status)) {
      const waiting = await this.prisma.workshopOrder.count({
        where: {
          id: orderId,
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
          ...boardPickupWhere(),
        },
      });
      if (waiting === 0) {
        throw new ConflictException({
          code: 'CUSTOMER_CONTACT_NOT_APPLICABLE',
          message: 'The customer can no longer be contacted for this order.',
        });
      }
      stage = 'ready';
    }
    return { order, stage, scope, actorUserId };
  }

  /** The email that may go out now, or null: no confirmed address, no consent, or nothing to announce. */
  private async prepareEmail(
    scope: EstimateScope,
    order: ContactOrder,
    stage: ContactStage,
  ) {
    const pickupAt = order.pickup_promised_at;
    if (
      !order.customer ||
      order.purpose !== WorkshopOrderPurpose.CUSTOMER_REPAIR ||
      (stage === 'open' && (!pickupAt || pickupAt.getTime() <= Date.now()))
    ) {
      return null;
    }
    const [site, tenant] = await Promise.all([
      this.prisma.site.findFirst({
        where: { id: scope.siteId, tenant_id: scope.tenantId },
        select: { legal_entity: true },
      }),
      this.prisma.tenant.findFirst({
        where: { id: scope.tenantId },
        select: { default_locale: true },
      }),
    ]);
    if (!site) return null;
    const draft = emailDraft(stage, order, {
      sellerEntity: site.legal_entity,
      tenantDefaultLocale: tenant?.default_locale ?? 'de',
    });
    if (!draft) return null;
    const input = {
      tenantId: scope.tenantId,
      eventType:
        stage === 'open'
          ? NotificationEventType.WORKSHOP_PICKUP_DELAYED
          : NotificationEventType.WORKSHOP_ORDER_READY,
      occurrenceId: order.id,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${order.customer.id}`,
      workshopOrderId: order.id,
      sourceEntityType: 'WorkshopOrder',
      sourceEntityId: order.id,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId: site.legal_entity.id,
      email: draft,
      payload: { customer_id: order.customer.id },
    } satisfies EnqueueNotificationInput;
    const permission = await evaluateOutboxContactPermission(
      this.prisma,
      input,
    );
    if (permission.action === 'block') return null;
    return {
      kind: stage === 'open' ? ('PICKUP_DELAY' as const) : ('READY' as const),
      input,
    };
  }
}

/** Finished car: the ready notice. Unfinished order: the new pickup time. */
function emailDraft(
  stage: ContactStage,
  order: ContactOrder,
  seller: {
    sellerEntity: LegalEntitySellerRecord;
    tenantDefaultLocale: DisplayLanguage;
  },
): EmailDraft | null {
  const facts = {
    orderNumber: order.order_number,
    customer: order.customer,
    vehicle: order.vehicle,
    tenantDefaultLocale: seller.tenantDefaultLocale,
  };
  if (stage === 'open') {
    return buildPickupDelayEmail({
      ...facts,
      sellerEntity: seller.sellerEntity,
      pickupAt: order.pickup_promised_at!,
    });
  }
  // The send path refuses an incomplete seller, so none may be offered.
  if (!computeSellerReadiness(seller.sellerEntity).isReady) return null;
  const built = buildWorkshopOrderReadyCustomerEmail({
    ...facts,
    sellerName: seller.sellerEntity.name,
  });
  return built.ok ? built.draft : null;
}

function delayEmailBlocked(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'PICKUP_DELAY_EMAIL_BLOCKED',
    message: 'The customer cannot be emailed about the new pickup time.',
  });
}
