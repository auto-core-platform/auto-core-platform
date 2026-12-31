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
  SalesOrderStatus,
  type Prisma,
} from '@prisma/client';
import { assertNotSalesQuote } from '../helpers/sales-quote.helpers.js';
import { AuditService } from '../../audit/audit.service.js';
import { resolveCustomerDocumentLanguage } from '../../common/i18n/customer-document-language.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { buildEmailGreeting } from '../../customer/customer-salutation.js';
import { AtpService } from '../../inventory/atp.service.js';
import { NotificationCloudTasksService } from '../../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../../notifications/notification-outbox.service.js';
import { renderSalesPickupEmail } from '../../notifications/templates/customer-email-templates.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { wakeUpAfterCommit } from '../../workshop/workshop-estimate-email-queue.js';
import { resolveCustomerEmailRecipient } from '../../workshop/workshop-order-ready-customer-email.js';
import {
  activeSupplierLines,
  COUNTER_ORDER_STATUSES,
  customerDisplayName,
  daysWaiting,
  isAbandonedSupplierLine,
  isEverythingThere,
  isSentToSupplier,
  NOT_YET_ISSUED,
  lineProgress,
  NO_EMAIL,
  toEmailState,
  type EmailState,
} from './counter-parts.helpers.js';
import {
  articleIds,
  COUNTER_ORDER_SELECT,
  loadFreeStock,
  type CounterOrder,
} from './counter-parts.loader.js';
import type {
  CounterCancellationDto,
  CounterOrderStatusDto,
  CounterPickupDto,
} from './dto/counter-parts.dto.js';

/** One pickup e-mail per order: the outbox key makes every repeat a no-op. */
const pickupOccurrenceId = (orderId: string) => `sales-pickup:${orderId}`;

/** What the sales order and the counter show about ordered parts, and the pickup e-mail (AUT-4512). */
@Injectable()
export class CounterPickupService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AtpService) private readonly atp: AtpService,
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

  async status(orderId: string): Promise<CounterOrderStatusDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const order = await this.findOrder(tenantId, orderId);
    const free = await this.freeStock(tenantId, [order]);
    const closed = order.status === SalesOrderStatus.CANCELLED;
    // Handed over counts as collected, like invoiced (AUT-4530).
    const collected =
      order.status === SalesOrderStatus.INVOICED ||
      order.status === SalesOrderStatus.DELIVERED;
    const lines = order.items.flatMap((item) => {
      const progress = lineProgress(item);
      if (!progress.ordered) return [];
      return {
        salesOrderItemId: item.id,
        description: item.description,
        state: collected ? ('COLLECTED' as const) : progress.state,
        quantity: item.quantity.toString(),
        readyQuantity: progress.ready.toString(),
        missingQuantity: collected ? '0' : progress.missing.toString(),
        onOrderQuantity: progress.onOrder.toString(),
        preparedOrderId: progress.prepared.gt(0) ? preparedOrderId(item) : null,
        storagePlace: progress.storagePlace,
      };
    });
    return {
      lines: closed ? [] : lines,
      cancellations: await this.pendingCancellations(tenantId, order.id),
      everythingThere:
        !closed && !collected && isEverythingThere(order.items, free),
      canEmail: resolveCustomerEmailRecipient(order.customer).ok,
      phone: order.customer.phone,
      ...(await this.emailState(tenantId, order.id)),
    };
  }

  /** Orders of the active site whose parts wait for the customer, the ones not collected in time first. */
  async pickups(now: Date = new Date()): Promise<CounterPickupDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    if (!siteId) return [];
    const orders = await this.prisma.salesOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: { in: [...COUNTER_ORDER_STATUSES] as SalesOrderStatus[] },
        ...NOT_YET_ISSUED,
        purchase_order_items: { some: { sales_cancel_decision: null } },
      },
      select: COUNTER_ORDER_SELECT,
    });
    if (orders.length === 0) return [];
    const [free, site] = await Promise.all([
      this.freeStock(tenantId, orders),
      this.prisma.site.findFirst({
        where: { id: siteId, tenant_id: tenantId },
        select: { parts_pickup_reminder_days: true },
      }),
    ]);
    const ready = orders.filter((order) =>
      isEverythingThere(order.items, free),
    );
    const emails = await this.emailStateByOrder(
      tenantId,
      ready.map((order) => order.id),
    );
    return ready
      .map((order) => {
        const progress = order.items
          .map(lineProgress)
          .filter((entry) => entry.ordered && entry.readySince);
        const readySince = new Date(
          Math.max(...progress.map((entry) => entry.readySince!.getTime())),
        );
        const days = daysWaiting(readySince, now);
        return {
          salesOrderId: order.id,
          orderNumber: order.order_number,
          customerName: customerDisplayName(order.customer),
          phone: order.customer.phone,
          storagePlace: progress[0].storagePlace,
          daysWaiting: days,
          overdue: days >= (site?.parts_pickup_reminder_days ?? 14),
          ...(emails.get(order.id) ?? NO_EMAIL),
        };
      })
      .sort((a, b) => b.daysWaiting - a.daysWaiting);
  }

  /** Sends the pickup e-mail once; a repeat answers with the first send. */
  async sendEmail(orderId: string): Promise<CounterOrderStatusDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const order = await this.findOrder(tenantId, orderId);
    const free = await this.freeStock(tenantId, [order]);
    assertNotSalesQuote(order.status);
    if (
      order.status === SalesOrderStatus.CANCELLED ||
      order.status === SalesOrderStatus.INVOICED ||
      order.status === SalesOrderStatus.DELIVERED ||
      !isEverythingThere(order.items, free)
    ) {
      throw new ConflictException({
        code: 'SALES_PICKUP_NOT_READY',
        message: 'Not all parts of this order are ready for pickup.',
      });
    }
    const outboxId = await this.prisma.$transaction((tx) =>
      this.queueEmail(tx, tenantId, order),
    );
    if (outboxId) {
      await wakeUpAfterCommit(this.wakeUps, outboxId, tenantId);
    }
    return this.status(orderId);
  }

  /** The new outbox row, or null when the e-mail was queued before. */
  private async queueEmail(
    tx: Prisma.TransactionClient,
    tenantId: string,
    order: CounterOrder,
  ): Promise<string | null> {
    const recipient = resolveCustomerEmailRecipient(order.customer);
    if (!recipient.ok) {
      throw emailUnavailable();
    }
    const [site, tenant] = await Promise.all([
      tx.site.findFirst({
        where: { id: order.site_id ?? '', tenant_id: tenantId },
        select: { legal_entity: { select: { id: true, name: true } } },
      }),
      tx.tenant.findFirst({
        where: { id: tenantId },
        select: { default_locale: true },
      }),
    ]);
    if (!site) throw emailUnavailable();
    const documentLocale = resolveCustomerDocumentLanguage(
      { preferred_language: order.customer.preferred_language },
      tenant?.default_locale ?? 'de',
    );
    const queued = await this.outbox.enqueueInTx(tx, {
      tenantId,
      eventType: NotificationEventType.SALES_ORDER_PICKUP_READY,
      occurrenceId: pickupOccurrenceId(order.id),
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${order.customer.id}`,
      sourceEntityType: 'SalesOrder',
      sourceEntityId: order.id,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId: site.legal_entity.id,
      email: renderSalesPickupEmail({
        recipientEmail: recipient.recipientEmail,
        senderName: site.legal_entity.name,
        orderNumber: order.order_number,
        documentLocale,
        greeting: buildEmailGreeting(order.customer, documentLocale),
      }),
      payload: { customer_id: order.customer.id },
    });
    if (queued.blocked) throw emailUnavailable();
    if (!queued.created) return null;
    await this.audit.recordTenantMutation(
      {
        entityType: 'NotificationOutbox',
        entityId: queued.id,
        action: AuditLogAction.CREATE,
        source: 'sales-order-pickup-email',
        after: {
          sales_order_id: order.id,
          event_type: NotificationEventType.SALES_ORDER_PICKUP_READY,
        },
      },
      tx,
    );
    return queued.id;
  }

  private async findOrder(
    tenantId: string,
    orderId: string,
  ): Promise<CounterOrder> {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: { in: siteIds } },
      select: COUNTER_ORDER_SELECT,
    });
    if (!order) throw new NotFoundException('Sales order not found');
    return order;
  }

  /** Free stock of the site the orders belong to; they share one site. */
  private freeStock(tenantId: string, orders: CounterOrder[]) {
    return loadFreeStock(this.prisma, this.atp, {
      tenantId,
      siteId: orders[0].site_id ?? '',
      itemIds: articleIds(orders),
    });
  }

  /** Supplier lines of cancelled sales lines that still wait for the clerk's decision. */
  private async pendingCancellations(
    tenantId: string,
    orderId: string,
  ): Promise<CounterCancellationDto[]> {
    const items = await this.prisma.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        sales_order_id: orderId,
        sales_cancel_decision: null,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        quantity: true,
        quantity_received: true,
        sales_cancel_decision: true,
        catalog_item_id: true,
        sales_order_item: { select: { catalog_item_id: true } },
        sales_order: { select: { status: true } },
        catalog_item: { select: { sku: true, name: true } },
        purchase_order: {
          select: { id: true, order_number: true, status: true, sent_at: true },
        },
      },
    });
    const abandoned = activeSupplierLines(items).filter(
      isAbandonedSupplierLine,
    );
    return abandoned.map((item) => ({
      purchaseOrderItemId: item.id,
      purchaseOrderId: item.purchase_order.id,
      purchaseOrderNumber: item.purchase_order.order_number,
      partName: `${item.catalog_item.sku} · ${item.catalog_item.name}`,
      quantity: item.quantity.toString(),
      receivedQuantity: item.quantity_received.toString(),
      sent: isSentToSupplier(item.purchase_order),
    }));
  }

  private async emailState(
    tenantId: string,
    orderId: string,
  ): Promise<EmailState> {
    const states = await this.emailStateByOrder(tenantId, [orderId]);
    return states.get(orderId) ?? NO_EMAIL;
  }

  private async emailStateByOrder(
    tenantId: string,
    orderIds: string[],
  ): Promise<Map<string, EmailState>> {
    if (orderIds.length === 0) return new Map();
    const rows = await this.prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        event_type: NotificationEventType.SALES_ORDER_PICKUP_READY,
        source_entity_id: { in: orderIds },
      },
      select: { source_entity_id: true, createdAt: true, status: true },
    });
    return new Map(
      rows.map((row) => [row.source_entity_id!, toEmailState(row)]),
    );
  }
}

/** The first supplier order for this line that nobody has sent yet. */
function preparedOrderId(item: CounterOrder['items'][number]): string | null {
  const waiting = activeSupplierLines(item.purchase_order_items).find(
    (line) =>
      line.catalog_item_id === item.catalog_item_id &&
      !isSentToSupplier(line.purchase_order),
  );
  return waiting?.purchase_order.id ?? null;
}

function emailUnavailable(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'SALES_PICKUP_EMAIL_UNAVAILABLE',
    message: 'No e-mail can be sent to this customer. Please call instead.',
  });
}
