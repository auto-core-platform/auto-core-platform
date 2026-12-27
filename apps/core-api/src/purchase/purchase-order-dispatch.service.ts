import {
  BadRequestException,
  ConflictException,
  Inject,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { assertVendorActiveForOrdering } from './purchase-order-guards.helpers.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from './purchase-order-item-order.js';
import {
  AuditLogAction,
  PurchaseOrderStatus,
  type Prisma,
} from '@prisma/client';
import * as Sentry from '@sentry/node';
import { AuditService } from '../audit/audit.service.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { formatPersonName } from '../common/services/tenant-user-contact.util.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import type { SendPurchaseOrderDto } from './dto/send-purchase-order.dto.js';
import {
  buildPurchaseOrderEmail,
  buildPurchaseOrderDocumentData,
  type PurchaseOrderDocumentData,
  type PurchaseOrderNotice,
} from './purchase-order-document.data.js';
import { loadSupplierNumbers } from './purchase-order-supplier-numbers.js';
import {
  claimPurchaseOrderSend,
  releasePurchaseOrderSend,
} from './purchase-order-send-claim.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as CODES } from './purchase-order-send.constants.js';
import {
  canInformSupplier,
  loadSupplierChanges,
} from './purchase-order-supplier-change.js';
import { deliverPurchaseEmail } from './purchase-email.js';
import { PurchaseService } from './purchase.service.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildPurchaseOrderDocument } from './purchase-order-document.document.js';

interface SendState {
  order_number: string;
  status: PurchaseOrderStatus;
  sent_at: Date | null;
  without_order: boolean;
  supplier_change_pending: boolean;
  updatedAt: Date;
}

const RESEND_EVENTS = {
  order: 'PURCHASE_ORDER_RESENT',
  change: 'PURCHASE_ORDER_CHANGE_SENT',
  cancellation: 'PURCHASE_ORDER_CANCEL_SENT',
} as const;

const asLine = (item: { id: string }) => ({ catalog_item_id: item.id });

function resendNotAllowed() {
  return new ConflictException({
    code: CODES.PURCHASE_ORDER_RESEND_NOT_ALLOWED,
    message: 'This purchase order cannot be sent to the supplier again.',
  });
}

function sendInProgress() {
  return new ConflictException({
    code: CODES.PURCHASE_ORDER_SEND_IN_PROGRESS,
    message: 'This purchase order is being sent.',
  });
}

/** Renders the purchase order PDF and sends it to the vendor (AUT-1568). Everything is tenant and site scoped. */
@Injectable()
export class PurchaseOrderDispatchService {
  private readonly logger = new Logger(PurchaseOrderDispatchService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    private readonly typst: TypstRenderer,
    private readonly providers: EmailProviderResolver,
    private readonly audit: AuditService,
    private readonly purchaseService: PurchaseService,
  ) {}

  async renderPdf(
    id: string,
    language: DisplayLanguage = 'de',
  ): Promise<{
    filename: string;
    pdf: Buffer;
    data: PurchaseOrderDocumentData;
  }> {
    const data = await this.loadDocumentData(id);
    return this.renderData(data, language);
  }

  private async renderData(
    data: PurchaseOrderDocumentData,
    language: DisplayLanguage,
  ) {
    const pdf = await this.renderDocument(data, language);
    return { filename: `${data.orderNumber}.pdf`, pdf, data };
  }

  async send(id: string, dto: SendPurchaseOrderDto) {
    // AUT-3294: a re-send is asked for explicitly, so a late second "send" of a draft stays refused (AUT-3290).
    if (dto.resend) return this.sendAgain(id, dto);
    const language = dto.language ?? 'de';
    await this.assertDraft(id);
    const [tenantId, siteId] = await this.scope();
    // The reservation comes before the e-mail; a second request stops here.
    const claim = await claimPurchaseOrderSend(this.prisma, {
      id,
      tenantId,
      siteId,
    });
    if (!claim) {
      await this.assertDraft(id);
      throw sendInProgress();
    }

    let emailed: { orderNumber: string; recipient: string };
    try {
      emailed = await this.emailOrder(id, dto, language);
    } catch (error) {
      await releasePurchaseOrderSend(this.prisma, claim);
      throw error;
    }

    // From here the e-mail has left: if this fails the reservation stays, so a retry cannot send it again.
    const updated = await this.purchaseService.markAsSent(id);
    await this.audit.recordTenantMutation({
      entityType: 'PurchaseOrder',
      entityId: id,
      action: AuditLogAction.UPDATE,
      after: {
        event: 'PURCHASE_ORDER_EMAILED',
        ...emailed,
        sentAt: new Date().toISOString(),
      },
    });
    return updated;
  }

  private async emailOrder(
    id: string,
    dto: SendPurchaseOrderDto,
    language: DisplayLanguage,
  ) {
    await this.assertVendorActive(id);
    const loaded = await this.loadDocumentData(id);
    if (loaded.lines.length === 0) {
      throw new UnprocessableEntityException({
        code: 'PURCHASE_ORDER_NO_ITEMS',
        message: 'Add at least one item before marking the order as sent.',
      });
    }
    const { recipient, data } = await this.email(loaded, dto, language);

    return { orderNumber: data.orderNumber, recipient };
  }

  /** AUT-3294: a sent order goes out again, as a change or cancellation when the supplier's version is outdated. */
  private async sendAgain(id: string, dto: SendPurchaseOrderDto) {
    const before = await this.sendState(id);
    if (!canInformSupplier(before)) throw resendNotAllowed();
    const [tenantId, siteId] = await this.scope();
    const claim = await claimPurchaseOrderSend(this.prisma, {
      id,
      tenantId,
      siteId,
      status: before.status,
      sentAt: before.sent_at,
    });
    if (!claim) throw sendInProgress();
    try {
      await this.emailAgain(id, dto);
    } finally {
      await releasePurchaseOrderSend(this.prisma, claim);
    }
    return this.purchaseService.findOne(id);
  }

  private async emailAgain(id: string, dto: SendPurchaseOrderDto) {
    // Read after the reservation: it moves `updatedAt`, which shows later changes.
    const order = await this.sendState(id);
    const loadedAt = new Date();
    const loaded = await this.loadDocumentData(id);
    // A deactivated vendor still hears about changes, but gets no order again (AUT-2574).
    if (!loaded.notice) await this.assertVendorActive(id);
    const { recipient, data } = await this.email(
      loaded,
      dto,
      dto.language ?? 'de',
    );
    await this.markInformed(this.prisma, id, order, loadedAt);
    await this.recordSupplierContact(this.prisma, id, {
      event: RESEND_EVENTS[data.notice ?? 'order'],
      orderNumber: data.orderNumber,
      recipient,
      sentAt: loadedAt.toISOString(),
    });
  }

  /** AUT-3294: the supplier heard about the change or cancellation on the phone. */
  async recordPhoneInformed(id: string) {
    const order = await this.sendState(id);
    if (!order.supplier_change_pending || !canInformSupplier(order)) {
      throw new ConflictException({
        code: CODES.PURCHASE_ORDER_NOTHING_TO_REPORT,
        message: 'There is no change the supplier still has to hear about.',
      });
    }
    const informedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.markInformed(tx, id, order, informedAt);
      await this.recordSupplierContact(tx, id, {
        event: 'PURCHASE_ORDER_PHONE_INFORMED',
        orderNumber: order.order_number,
        informedAt: informedAt.toISOString(),
      });
    });
    return this.purchaseService.findOne(id);
  }

  private async email(
    loaded: PurchaseOrderDocumentData,
    dto: SendPurchaseOrderDto,
    language: DisplayLanguage,
  ) {
    const recipient = (dto.recipientEmail ?? loaded.vendor.email ?? '').trim();
    if (!isPlainEmailAddress(recipient)) {
      throw new BadRequestException({
        code: CODES.PURCHASE_ORDER_RECIPIENT_INVALID,
        message: 'The recipient e-mail address is missing or invalid.',
      });
    }

    const { pdf, filename, data } = await this.renderData(loaded, language);
    await deliverPurchaseEmail(this.providers, this.logger, {
      recipient,
      buyer: data.buyer,
      ...buildPurchaseOrderEmail(data, language),
      tag: 'purchase-order',
      attachment: { filename, content: pdf },
      idempotencyKey: `purchase-order-${data.orderNumber}-${Date.now()}`,
    });
    return { recipient, data };
  }

  private async markInformed(
    client: Pick<Prisma.TransactionClient, 'purchaseOrder'>,
    id: string,
    order: SendState,
    informedAt: Date,
  ): Promise<void> {
    const [tenantId, siteId] = await this.scope();
    const where = { id, tenant_id: tenantId, site_id: siteId };
    // Changed again while the message went out: that change stays pending.
    const { count } = await client.purchaseOrder.updateMany({
      where: { ...where, updatedAt: order.updatedAt },
      data: {
        supplier_change_pending: false,
        supplier_informed_at: informedAt,
      },
    });
    if (count === 0) {
      await client.purchaseOrder.updateMany({
        where,
        data: { supplier_informed_at: informedAt },
      });
    }
  }

  private async recordSupplierContact(
    client: Pick<PrismaService, 'auditLog'>,
    id: string,
    after: Record<string, string>,
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'PurchaseOrder',
        entityId: id,
        action: AuditLogAction.UPDATE,
        after,
      },
      client,
    );
  }

  private async assertDraft(id: string): Promise<void> {
    const order = await this.sendState(id);
    if (order.status !== PurchaseOrderStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT purchase orders can be marked as sent',
      );
    }
  }

  private async sendState(id: string): Promise<SendState> {
    const [tenantId, siteId] = await this.scope();
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: {
        order_number: true,
        status: true,
        sent_at: true,
        without_order: true,
        supplier_change_pending: true,
        updatedAt: true,
      },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');
    return order;
  }

  private async scope(): Promise<[string, string]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }

  private async assertVendorActive(id: string): Promise<void> {
    const [tenantId, siteId] = await this.scope();
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { vendor: { select: { is_active: true } } },
    });
    if (order) assertVendorActiveForOrdering(order.vendor);
  }

  private async loadDocumentData(
    id: string,
  ): Promise<PurchaseOrderDocumentData> {
    const [tenantId, siteId] = await this.scope();
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: {
        vendor: true,
        site: { include: { legal_entity: true } },
        items: {
          ...PURCHASE_ORDER_ITEMS_ORDERED,
          include: {
            catalog_item: true,
            replaces: { select: { id: true } },
            replaced_by: {
              select: {
                replacement_id: true,
                new_item_id: true,
                quantity: true,
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');

    const notice = await this.loadNotice(tenantId, order);
    const articleNumbers = await loadSupplierNumbers(this.prisma, tenantId, {
      ...order,
      items: [...order.items, ...(notice?.removedItems ?? []).map(asLine)],
    });
    return buildPurchaseOrderDocumentData(
      order,
      articleNumbers,
      notice,
      await this.loadContact(tenantId),
    );
  }

  private async loadNotice(
    tenantId: string,
    order: {
      id: string;
      status: PurchaseOrderStatus;
      supplier_change_pending: boolean;
      supplier_change_since: Date | null;
      items: {
        id: string;
        quantity: unknown;
        unit_cost: unknown;
        replaces?: unknown[];
      }[];
    },
  ): Promise<PurchaseOrderNotice | undefined> {
    if (order.status === PurchaseOrderStatus.CANCELLED) {
      return { kind: 'cancellation' };
    }
    // Once the supplier was told, a re-send is the order again.
    if (!order.supplier_change_pending || !order.supplier_change_since) {
      return undefined;
    }
    const changes = await loadSupplierChanges(
      this.prisma,
      tenantId,
      order.id,
      order.supplier_change_since,
      // Only lines the document prints: replacement lines are left out.
      order.items.filter((item) => !item.replaces?.length),
    );
    // Changed back to what the supplier has: it is just the order again.
    if (changes.marks.size === 0 && changes.removed.length === 0) {
      return undefined;
    }
    const catalogItems = await this.prisma.catalogItem.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: changes.removed.map((line) => line.catalog_item_id) },
      },
      select: { id: true, sku: true, name: true, unit: true },
    });
    const byId = new Map(catalogItems.map((item) => [item.id, item]));
    return {
      kind: 'change',
      changes,
      removedItems: changes.removed.flatMap(
        (line) => byId.get(line.catalog_item_id) ?? [],
      ),
    };
  }

  /** AUT-3299: the signed-in person is the supplier's contact. `userId` is the Firebase uid. */
  private async loadContact(tenantId: string) {
    const userId = TenantContextStorage.getUser()?.userId;
    if (!userId) return null;
    const user = await this.prisma.user.findFirst({
      where: {
        firebaseUid: userId,
        memberships: { some: { tenant_id: tenantId } },
      },
      select: { email: true, firstName: true, lastName: true },
    });
    return user
      ? {
          name: formatPersonName(user.firstName, user.lastName),
          email: user.email,
        }
      : null;
  }

  private async renderDocument(
    data: PurchaseOrderDocumentData,
    language: DisplayLanguage,
  ): Promise<Buffer> {
    try {
      const tenantId = await this.tenantContext.getTenantId();
      return await Sentry.startSpan(
        { name: 'Render purchase order PDF', op: 'pdf.render' },
        () =>
          this.typst.render({
            tenantId,
            ...buildPurchaseOrderDocument(tenantId, data, language),
          }),
      );
    } catch (error) {
      this.logger.error(`Purchase order PDF render failed: ${String(error)}`);
      // "Busy" and "this text cannot be printed" reach the user as they are.
      if (error instanceof HttpException && error.getStatus() !== 500) {
        throw error;
      }
      throw new ServiceUnavailableException({
        code: CODES.PURCHASE_ORDER_PDF_UNAVAILABLE,
        message: 'The purchase order PDF could not be generated.',
      });
    }
  }
}
