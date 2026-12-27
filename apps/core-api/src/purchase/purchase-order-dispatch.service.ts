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
import { AuditLogAction, PurchaseOrderStatus } from '@prisma/client';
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
} from './purchase-order-document.data.js';
import { loadSupplierNumbers } from './purchase-order-supplier-numbers.js';
import {
  claimPurchaseOrderSend,
  releasePurchaseOrderSend,
} from './purchase-order-send-claim.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as CODES } from './purchase-order-send.constants.js';
import { deliverPurchaseEmail } from './purchase-email.js';
import { PurchaseService } from './purchase.service.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildPurchaseOrderDocument } from './purchase-order-document.document.js';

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
      throw new ConflictException({
        code: CODES.PURCHASE_ORDER_SEND_IN_PROGRESS,
        message: 'This purchase order is being sent.',
      });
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

    return { orderNumber: data.orderNumber, recipient };
  }

  private async assertDraft(id: string): Promise<void> {
    const [tenantId, siteId] = await this.scope();
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { status: true },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');
    if (order.status !== PurchaseOrderStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT purchase orders can be marked as sent',
      );
    }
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
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');

    return buildPurchaseOrderDocumentData(
      order,
      await loadSupplierNumbers(this.prisma, tenantId, order),
      await this.loadContact(tenantId),
    );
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
