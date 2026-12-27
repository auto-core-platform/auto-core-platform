import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditLogAction, SalesOrderStatus, type Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { isPlainEmailAddress } from '../../notifications/email/email-address.js';
import { EmailProviderResolver } from '../../notifications/email/email-provider.resolver.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { deliverPurchaseEmail } from '../../purchase/purchase-email.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { checkPayerBlock } from '../../workshop/workshop-payer-block.helpers.js';
import { DOCUMENT_LINE_ORDER } from '../helpers/document-line-order.js';
import { assertSalesOrderCustomerAllowed } from '../helpers/sales-order-customer-block.helpers.js';
import {
  isSalesQuote,
  isSalesQuoteExpired,
  salesQuoteNotOpen,
} from '../helpers/sales-quote.helpers.js';
import type {
  ConvertSalesQuoteDto,
  SendSalesQuoteDto,
} from './dto/sales-quote.dto.js';
import {
  buildSalesQuoteDocument,
  buildSalesQuoteEmail,
  salesQuoteSellerName,
} from './sales-quote.document.js';
import { SalesOrderService } from './sales-order.service.js';

function quoteRecipient(email: string | null | undefined): string {
  const recipient = (email ?? '').trim();
  if (isPlainEmailAddress(recipient)) return recipient;
  throw new BadRequestException({
    code: 'SALES_QUOTE_RECIPIENT_INVALID',
    message: 'The recipient e-mail address is missing or invalid.',
  });
}

function quoteExpired() {
  return new ConflictException({
    code: 'SALES_QUOTE_EXPIRED',
    message: 'The validity of this quote has passed.',
  });
}

/** AUT-3370: print, mail, convert and reject a parts quote. Everything is tenant and site scoped. */
@Injectable()
export class SalesQuoteService {
  private readonly logger = new Logger(SalesQuoteService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    private readonly typst: TypstRenderer,
    private readonly providers: EmailProviderResolver,
    private readonly audit: AuditService,
    private readonly salesOrders: SalesOrderService,
  ) {}

  /** Positions, prices and discounts stay as they are: only the status changes. */
  async convert(id: string, dto: ConvertSalesQuoteDto) {
    const quote = await this.load(id);
    if (quote.status !== SalesOrderStatus.QUOTE) throw salesQuoteNotOpen();
    if (isSalesQuoteExpired(quote.quote_valid_until) && !dto.acceptExpired) {
      throw quoteExpired();
    }
    const tenantId = await this.tenantContext.getTenantId();
    const recordBlockOverride = await assertSalesOrderCustomerAllowed(
      {
        prisma: this.prisma,
        tenantContext: this.tenantContext,
        auditService: this.audit,
      },
      tenantId,
      quote.customer_id,
      dto,
      AuditLogAction.UPDATE,
    );
    const recordPayerException = await checkPayerBlock({
      db: this.prisma,
      tenantId,
      payerId: quote.bill_to_customer_id,
      customerId: quote.customer_id,
      override: dto,
      entityType: 'SalesOrder',
      getUser: () => this.tenantContext.getAuthenticatedUser(),
    });
    await this.leaveQuote(id, SalesOrderStatus.DRAFT, async (tx) => {
      await recordBlockOverride(tx, id);
      await recordPayerException({ orderId: id, auditService: this.audit, tx });
    });
    return this.salesOrders.findOne(id);
  }

  async reject(id: string) {
    // Names an unknown order as such (404) rather than as a closed quote.
    await this.load(id);
    await this.leaveQuote(id, SalesOrderStatus.QUOTE_REJECTED);
    return this.salesOrders.findOne(id);
  }

  async renderPdf(id: string, language: DisplayLanguage = 'de') {
    const quote = await this.load(id);
    if (!isSalesQuote(quote.status)) throw salesQuoteNotOpen();
    return this.render(quote, language);
  }

  async send(id: string, dto: SendSalesQuoteDto) {
    const quote = await this.load(id);
    if (quote.status !== SalesOrderStatus.QUOTE) throw salesQuoteNotOpen();
    if (isSalesQuoteExpired(quote.quote_valid_until)) throw quoteExpired();
    const recipient = quoteRecipient(
      dto.recipientEmail ?? quote.customer.email,
    );
    const language =
      dto.language ?? quote.customer.preferred_language ?? ('de' as const);
    const { pdf, filename } = await this.render(quote, language);
    await deliverPurchaseEmail(this.providers, this.logger, {
      recipient,
      buyer: {
        name: salesQuoteSellerName(quote),
        email: quote.site?.legal_entity?.email ?? null,
      },
      ...buildSalesQuoteEmail(quote, language),
      tag: 'sales-quote',
      notDeliveredCode: 'SALES_QUOTE_EMAIL_NOT_DELIVERED',
      attachment: { filename, content: pdf },
      idempotencyKey: `sales-quote-${id}-${Date.now()}`,
    });
    await this.audit.recordTenantMutation({
      entityType: 'SalesOrder',
      entityId: id,
      action: AuditLogAction.UPDATE,
      after: {
        event: 'SALES_QUOTE_EMAILED',
        orderNumber: quote.order_number,
        recipient,
        sentAt: new Date().toISOString(),
      },
    });
    return { recipient };
  }

  /** The status guard in the write lets a quote be converted or rejected once only. */
  private async leaveQuote(
    id: string,
    to: SalesOrderStatus,
    alongside?: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    const [tenantId, siteIds] = await this.scope();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.salesOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          site_id: { in: siteIds },
          status: SalesOrderStatus.QUOTE,
        },
        data: { status: to },
      });
      if (count === 0) throw salesQuoteNotOpen();
      await alongside?.(tx);
      await this.audit.recordTenantMutation(
        {
          entityType: 'SalesOrder',
          entityId: id,
          action: AuditLogAction.UPDATE,
          before: { status: SalesOrderStatus.QUOTE },
          after: { status: to },
        },
        tx,
      );
    });
  }

  private async scope(): Promise<[string, string[]]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
    ]);
  }

  private async load(id: string) {
    const [tenantId, siteIds] = await this.scope();
    const quote = await this.prisma.salesOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: siteIds } },
      include: {
        customer: true,
        site: { include: { legal_entity: true } },
        items: { orderBy: [...DOCUMENT_LINE_ORDER] },
      },
    });
    if (!quote) throw new NotFoundException('Sales order not found');
    return quote;
  }

  private async render(
    quote: Awaited<ReturnType<SalesQuoteService['load']>>,
    language: DisplayLanguage,
  ) {
    try {
      const tenantId = await this.tenantContext.getTenantId();
      const pdf = await this.typst.render({
        tenantId,
        ...buildSalesQuoteDocument(tenantId, quote, language),
      });
      return { pdf, filename: `${quote.order_number}.pdf` };
    } catch (error) {
      this.logger.error(`Quote PDF render failed: ${String(error)}`);
      // "Busy" and "this text cannot be printed" reach the user as they are.
      if (error instanceof HttpException && error.getStatus() !== 500) {
        throw error;
      }
      throw new ServiceUnavailableException({
        code: 'SALES_QUOTE_PDF_UNAVAILABLE',
        message: 'The quote PDF could not be generated.',
      });
    }
  }
}
