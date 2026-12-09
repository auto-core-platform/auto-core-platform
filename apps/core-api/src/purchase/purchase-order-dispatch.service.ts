import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction, PurchaseOrderStatus } from '@prisma/client';
import * as Sentry from '@sentry/node';
import { AuditService } from '../audit/audit.service.js';
import { PlaywrightBrowserService } from '../common/index.js';
import { installPdfRendererRequestGuard } from '../common/pdf/pdf-page-request-guard.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../notifications/notification-delivery.config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import type { SendPurchaseOrderDto } from './dto/send-purchase-order.dto.js';
import {
  buildPurchaseOrderEmail,
  buildPurchaseOrderHtml,
  type PurchaseOrderDocumentData,
} from './purchase-order-document.layout.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as CODES } from './purchase-order-send.constants.js';
import { PurchaseService } from './purchase.service.js';

const RENDER_TIMEOUT_MS = 15_000;

const money = new Intl.NumberFormat('de-AT', {
  style: 'currency',
  currency: 'EUR',
});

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
    private readonly browserService: PlaywrightBrowserService,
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
    const pdf = await this.renderHtmlToPdf(
      buildPurchaseOrderHtml(data, language),
    );
    return { filename: `${data.orderNumber}.pdf`, pdf, data };
  }

  async send(id: string, dto: SendPurchaseOrderDto) {
    const language = dto.language ?? 'de';
    const { pdf, filename, data } = await this.renderPdf(id, language);
    const status = await this.currentStatus(id);
    if (status !== PurchaseOrderStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT purchase orders can be marked as sent',
      );
    }
    const recipient = (dto.recipientEmail ?? data.vendor.email).trim();
    if (!isPlainEmailAddress(recipient)) {
      throw new BadRequestException({
        code: CODES.PURCHASE_ORDER_RECIPIENT_INVALID,
        message: 'The recipient e-mail address is missing or invalid.',
      });
    }

    await this.deliver(recipient, data, language, filename, pdf);

    const updated = await this.purchaseService.markAsSent(id);
    await this.audit.recordTenantMutation({
      entityType: 'PurchaseOrder',
      entityId: id,
      action: AuditLogAction.UPDATE,
      after: {
        event: 'PURCHASE_ORDER_EMAILED',
        orderNumber: data.orderNumber,
        recipient,
        sentAt: new Date().toISOString(),
      },
    });
    return updated;
  }

  private async deliver(
    recipient: string,
    data: PurchaseOrderDocumentData,
    language: DisplayLanguage,
    filename: string,
    pdf: Buffer,
  ): Promise<void> {
    const notDelivered = (message: string) =>
      new UnprocessableEntityException({
        code: CODES.PURCHASE_ORDER_EMAIL_NOT_DELIVERED,
        message,
      });
    const config = readNotificationDeliveryConfig();
    const decision = decideEmailDelivery({
      mode: config.mode,
      liveProvider: config.liveProvider,
      allowlist: config.allowlist,
      recipientEmail: recipient,
    });
    if (decision.action === 'suppress' || !config.fromAddress) {
      throw notDelivered('E-mail delivery is not enabled for this recipient.');
    }
    SideEffectGuard.assertAllowed('EMAIL');
    const message = buildPurchaseOrderEmail(data, language);
    try {
      await this.providers.resolve(decision.provider).send(
        {
          to: recipient,
          from: { email: config.fromAddress, name: data.buyer.name },
          replyTo: data.buyer.email
            ? { email: data.buyer.email, name: data.buyer.name }
            : null,
          subject: message.subject,
          text: message.text,
          tags: ['purchase-order'],
          attachments: [
            { filename, contentType: 'application/pdf', content: pdf },
          ],
        },
        { idempotencyKey: `purchase-order-${data.orderNumber}-${Date.now()}` },
      );
    } catch (error) {
      this.logger.warn(`Purchase order e-mail failed: ${String(error)}`);
      throw notDelivered('The e-mail could not be delivered.');
    }
  }

  private async currentStatus(id: string): Promise<PurchaseOrderStatus> {
    const [tenantId, siteId] = await this.scope();
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { status: true },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');
    return order.status;
  }

  private async scope(): Promise<[string, string]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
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
          include: { catalog_item: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');

    const vendorArticles = await this.prisma.vendorArticle.findMany({
      where: {
        tenant_id: tenantId,
        vendor_id: order.vendor_id,
        catalog_item_id: { in: order.items.map((i) => i.catalog_item_id) },
      },
      orderBy: { createdAt: 'asc' },
      select: { catalog_item_id: true, vendor_article_no: true },
    });
    const articleNoByItem = new Map<string, string>();
    for (const article of vendorArticles) {
      if (!articleNoByItem.has(article.catalog_item_id)) {
        articleNoByItem.set(article.catalog_item_id, article.vendor_article_no);
      }
    }

    const entity = order.site?.legal_entity;
    let total = 0;
    const lines = order.items.map((item, index) => {
      const lineTotal = Number(item.quantity) * Number(item.unit_cost);
      total += lineTotal;
      return {
        position: index + 1,
        vendorArticleNo: articleNoByItem.get(item.catalog_item_id) ?? null,
        sku: item.catalog_item.sku,
        name: item.catalog_item.name,
        quantity: String(Number(item.quantity)),
        unit: item.catalog_item.unit,
        unitCost: money.format(Number(item.unit_cost)),
        lineTotal: money.format(lineTotal),
      };
    });
    return {
      orderNumber: order.order_number,
      createdAt: order.createdAt,
      buyer: {
        name: entity?.name ?? order.site?.name ?? '',
        street: entity?.address_street ?? null,
        zipCity:
          [entity?.address_zip, entity?.address_city]
            .filter(Boolean)
            .join(' ') || null,
        email: entity?.email ?? null,
        phone: entity?.phone ?? null,
      },
      vendor: {
        name: order.vendor.name,
        email: order.vendor.email,
        accountNumber: order.vendor.account_number,
      },
      lines,
      total: money.format(total),
    };
  }

  private async renderHtmlToPdf(html: string): Promise<Buffer> {
    try {
      return await Sentry.startSpan(
        { name: 'Render purchase order PDF', op: 'pdf.render' },
        async () => {
          const browser = await this.browserService.getBrowser();
          const page = await browser.newPage();
          try {
            await installPdfRendererRequestGuard(page);
            await page.setContent(html, { timeout: 10_000 });
            const pdf = await this.browserService.withTimeout(
              page.pdf({
                format: 'A4',
                margin: {
                  top: '20mm',
                  right: '16mm',
                  bottom: '20mm',
                  left: '16mm',
                },
                printBackground: true,
              }),
              RENDER_TIMEOUT_MS,
              'Purchase order PDF render timed out after 15 seconds',
            );
            return Buffer.from(pdf);
          } finally {
            await page.close().catch((error: unknown) => {
              this.logger.error(`Failed to close PDF page: ${String(error)}`);
            });
          }
        },
      );
    } catch (error) {
      this.logger.error(`Purchase order PDF render failed: ${String(error)}`);
      throw new ServiceUnavailableException({
        code: CODES.PURCHASE_ORDER_PDF_UNAVAILABLE,
        message: 'The purchase order PDF could not be generated.',
      });
    }
  }
}
