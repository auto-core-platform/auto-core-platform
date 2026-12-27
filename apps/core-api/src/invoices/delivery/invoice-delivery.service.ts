import { randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  InvoiceDeliveryChannel,
  InvoiceDeliveryState,
  InvoiceStatus,
  Prisma,
  type InvoiceDelivery,
} from '@prisma/client';
import { resolveAuditActors } from '../../audit/audit-actor.resolver.js';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SideEffectGuard } from '../../dry-run/side-effect-guard.js';
import { EInvoiceArchiveReader } from '../../e-invoice/e-invoice-archive.reader.js';
import { isPlainEmailAddress } from '../../notifications/email/email-address.js';
import {
  EmailProviderError,
  type OutgoingEmail,
} from '../../notifications/email/email-provider.js';
import { EmailProviderResolver } from '../../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../../notifications/notification-delivery.config.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { InvoicePdfService } from '../invoice-pdf.service.js';
import { buildInvoiceEmail } from './invoice-delivery-email.js';
import type {
  CreateInvoiceDeliveryDto,
  InvoiceDeliveriesDto,
  InvoiceDeliveryDto,
} from './invoice-delivery.dto.js';
import * as errors from './invoice-delivery.errors.js';

const SEND_TIMEOUT_MS = 15_000;
/** A send still running after this belongs to a request that died. */
const ABANDONED_AFTER_MS = 10 * 60_000;

export const SENDABLE_INVOICE_STATUSES: readonly InvoiceStatus[] = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

const INVOICE_SELECT = {
  id: true,
  status: true,
  invoice_number: true,
  customer: { select: { email: true, preferred_language: true } },
  legal_entity: { select: { name: true, email: true } },
  site: { select: { legal_entity: { select: { name: true, email: true } } } },
  eInvoiceDocument: { select: { id: true } },
} satisfies Prisma.InvoiceSelect;

type SendableInvoice = Prisma.InvoiceGetPayload<{
  select: typeof INVOICE_SELECT;
}> & { tenantId: string };

type Message = Omit<OutgoingEmail, 'attachments' | 'from'> & {
  fromName: string;
};

const sellerOf = (invoice: SendableInvoice) =>
  invoice.legal_entity ?? invoice.site?.legal_entity ?? null;

const attachmentName = (invoice: SendableInvoice) =>
  `${(invoice.invoice_number ?? invoice.id).replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;

function emailFor(invoice: SendableInvoice) {
  return buildInvoiceEmail(
    {
      number: invoice.invoice_number ?? '',
      sellerName: sellerOf(invoice)?.name ?? '',
    },
    invoice.customer.preferred_language ?? 'de',
  );
}

/**
 * Sends the PDF of an issued invoice to the customer, or records that it was handed over on paper
 * (AUT-3332). Every read and write is tenant scoped and limited to the caller's sites.
 */
@Injectable()
export class InvoiceDeliveryService {
  private readonly logger = new Logger(InvoiceDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly pdfs: InvoicePdfService,
    private readonly archive: EInvoiceArchiveReader,
    private readonly providers: EmailProviderResolver,
    private readonly audit: AuditService,
  ) {}

  async list(invoiceId: string): Promise<InvoiceDeliveriesDto> {
    const invoice = await this.loadInvoice(invoiceId);
    const rows = await this.prisma.invoiceDelivery.findMany({
      where: { tenant_id: invoice.tenantId, invoice_id: invoice.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      deliveries: await this.present(invoice.tenantId, rows),
      draft: SENDABLE_INVOICE_STATUSES.includes(invoice.status)
        ? {
            recipientEmail: invoice.customer.email?.trim() || null,
            message: emailFor(invoice).message,
            attachmentName: attachmentName(invoice),
            eInvoice: Boolean(invoice.eInvoiceDocument),
          }
        : null,
    };
  }

  /** A repeat with the same key answers with the first delivery and sends nothing. */
  async create(
    invoiceId: string,
    idempotencyKey: string | undefined,
    dto: CreateInvoiceDeliveryDto,
  ): Promise<InvoiceDeliveryDto> {
    const key = idempotencyKey?.trim();
    if (!key) throw errors.invoiceDeliveryKeyRequired();
    const invoice = await this.loadInvoice(invoiceId);
    if (!SENDABLE_INVOICE_STATUSES.includes(invoice.status)) {
      throw errors.invoiceDeliveryNotIssued();
    }
    const earlier = await this.findByKey(invoice, key);
    if (earlier) return this.replay(earlier);
    const row =
      dto.channel === InvoiceDeliveryChannel.HANDED_OVER
        ? await this.recordHandover(invoice, key)
        : await this.sendEmail(invoice, key, dto);
    const [delivery] = await this.present(invoice.tenantId, [row]);
    return delivery;
  }

  private async replay(row: InvoiceDelivery): Promise<InvoiceDeliveryDto> {
    if (row.state === InvoiceDeliveryState.SENDING) {
      throw errors.invoiceDeliveryInProgress();
    }
    if (row.state === InvoiceDeliveryState.UNCONFIRMED) {
      throw errors.invoiceDeliveryUnconfirmed();
    }
    const [delivery] = await this.present(row.tenant_id, [row]);
    return delivery;
  }

  private async recordHandover(invoice: SendableInvoice, key: string) {
    const row = await this.claim(invoice, key, {
      channel: InvoiceDeliveryChannel.HANDED_OVER,
      state: InvoiceDeliveryState.SENT,
      recipient_email: null,
    });
    await this.recordAudit(row, 'INVOICE_HANDED_OVER');
    return row;
  }

  private async sendEmail(
    invoice: SendableInvoice,
    key: string,
    dto: CreateInvoiceDeliveryDto,
  ) {
    if (invoice.eInvoiceDocument) throw errors.invoiceDeliveryEInvoice();
    const message = this.message(invoice, dto);
    await this.releaseAbandoned(invoice);
    // The reservation comes before the e-mail; a second request stops here.
    const row = await this.claim(invoice, key, {
      channel: InvoiceDeliveryChannel.EMAIL,
      state: InvoiceDeliveryState.SENDING,
      recipient_email: message.to,
    });
    try {
      await this.transmit(invoice, message, row.id);
    } catch (error) {
      await this.settleFailure(row, error);
    }
    const sent = await this.setState(row, InvoiceDeliveryState.SENT);
    await this.recordAudit(sent, 'INVOICE_SENT');
    return sent;
  }

  private message(
    invoice: SendableInvoice,
    dto: CreateInvoiceDeliveryDto,
  ): Message {
    const to = (dto.recipientEmail ?? invoice.customer.email ?? '').trim();
    if (!isPlainEmailAddress(to))
      throw errors.invoiceDeliveryRecipientInvalid();
    const seller = sellerOf(invoice);
    const { subject, message } = emailFor(invoice);
    return {
      to,
      fromName: seller?.name ?? '',
      replyTo: seller?.email
        ? { email: seller.email, name: seller.name }
        : null,
      subject,
      text: dto.message?.trim() || message,
      tags: ['invoice'],
    };
  }

  private async transmit(
    invoice: SendableInvoice,
    { fromName, ...message }: Message,
    deliveryId: string,
  ): Promise<void> {
    const config = readNotificationDeliveryConfig();
    const decision = decideEmailDelivery({
      mode: config.mode,
      liveProvider: config.liveProvider,
      allowlist: config.allowlist,
      recipientEmail: message.to,
    });
    if (decision.action === 'suppress' || !config.fromAddress) {
      throw errors.invoiceDeliveryNotDelivered();
    }
    const content = await this.pdfBytes(invoice.id);
    SideEffectGuard.assertAllowed('EMAIL');
    await this.providers.resolve(decision.provider).send(
      {
        ...message,
        from: { email: config.fromAddress, name: fromName },
        attachments: [
          {
            filename: attachmentName(invoice),
            contentType: 'application/pdf',
            content,
          },
        ],
      },
      {
        idempotencyKey: `invoice-delivery-${deliveryId}`,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      },
    );
  }

  /** The same file as the PDF download; it is generated first when it is still missing. */
  private async pdfBytes(invoiceId: string): Promise<Buffer> {
    const legal = await this.archive.legalPdf({ invoiceId });
    if (legal) return buffer(legal.stream);
    await this.pdfs.generateNow(invoiceId);
    return buffer((await this.pdfs.getPdf(invoiceId)).stream);
  }

  /**
   * A timeout or an unexpected answer leaves open whether the e-mail left: the row stays and says so.
   * Anything that certainly sent nothing frees the reservation, so the same request can be repeated.
   */
  private async settleFailure(
    row: InvoiceDelivery,
    error: unknown,
  ): Promise<never> {
    if (isUnknownOutcome(error)) {
      await this.setState(row, InvoiceDeliveryState.UNCONFIRMED);
      throw errors.invoiceDeliveryUnconfirmed();
    }
    await this.prisma.invoiceDelivery.deleteMany({
      where: { id: row.id, tenant_id: row.tenant_id },
    });
    if (error instanceof EmailProviderError) {
      this.logger.warn(`Invoice e-mail failed: ${row.id}, ${error.code}`);
      throw errors.invoiceDeliveryNotDelivered();
    }
    throw error;
  }

  private async claim(
    invoice: SendableInvoice,
    key: string,
    data: Pick<InvoiceDelivery, 'channel' | 'state' | 'recipient_email'>,
  ): Promise<InvoiceDelivery> {
    try {
      return await this.prisma.invoiceDelivery.create({
        data: {
          ...data,
          id: randomUUID(),
          tenant_id: invoice.tenantId,
          invoice_id: invoice.id,
          request_key: key,
          created_by: this.tenantContext.getAuthenticatedUser()?.userId ?? null,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw errors.invoiceDeliveryInProgress();
      }
      throw error;
    }
  }

  private async releaseAbandoned(invoice: SendableInvoice): Promise<void> {
    await this.prisma.invoiceDelivery.updateMany({
      where: {
        tenant_id: invoice.tenantId,
        invoice_id: invoice.id,
        state: InvoiceDeliveryState.SENDING,
        createdAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) },
      },
      data: { state: InvoiceDeliveryState.UNCONFIRMED },
    });
  }

  private async setState(
    row: InvoiceDelivery,
    state: InvoiceDeliveryState,
  ): Promise<InvoiceDelivery> {
    await this.prisma.invoiceDelivery.updateMany({
      where: { id: row.id, tenant_id: row.tenant_id },
      data: { state },
    });
    return { ...row, state };
  }

  private findByKey(invoice: SendableInvoice, key: string) {
    return this.prisma.invoiceDelivery.findFirst({
      where: {
        tenant_id: invoice.tenantId,
        invoice_id: invoice.id,
        request_key: key,
      },
    });
  }

  private async recordAudit(row: InvoiceDelivery, event: string) {
    // On the invoice, so it shows in its change history. Never the address: it is erasable.
    await this.audit.recordTenantMutation({
      entityType: 'Invoice',
      entityId: row.invoice_id,
      action: AuditLogAction.UPDATE,
      after: { event, delivery_id: row.id },
    });
  }

  private async present(
    tenantId: string,
    rows: InvoiceDelivery[],
  ): Promise<InvoiceDeliveryDto[]> {
    const actors = await resolveAuditActors(
      this.prisma,
      tenantId,
      rows.map((row) => row.created_by),
    );
    return rows.map((row) => ({
      id: row.id,
      channel: row.channel,
      state: row.state,
      recipientEmail: row.recipient_email,
      createdAt: row.createdAt.toISOString(),
      createdByName: actors.get(row.created_by ?? '')?.name ?? null,
    }));
  }

  private async loadInvoice(invoiceId: string): Promise<SendableInvoice> {
    const tenantId = await this.tenantContext.getTenantId();
    const sites = await this.siteContext.listAuthorizedSiteIds();
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, site_id: { in: sites } },
      select: INVOICE_SELECT,
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return { ...invoice, tenantId };
  }
}

function isUnknownOutcome(error: unknown): boolean {
  return (
    (error instanceof EmailProviderError && error.code === 'TIMEOUT') ||
    (error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError'))
  );
}
