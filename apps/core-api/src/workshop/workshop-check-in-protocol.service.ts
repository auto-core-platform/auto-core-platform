import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  WorkshopCheckInStatus,
  type DisplayLanguage,
  type Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { resolveLegalEntityBrandingAndLogo } from '../invoices/invoice-pdf-branding.helpers.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../notifications/notification-delivery.config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadCheckInProtocolAddenda } from './workshop-check-in-addendum.document.js';
import { signedCheckInLanguage } from './workshop-check-in-acknowledgement.js';
import { getWorkshopCheckInProtocolCopy } from './workshop-check-in-protocol-copy.js';
import type { WorkshopCheckInEvidenceSnapshot } from './workshop-check-in-evidence-snapshot.js';
import {
  loadCheckInProtocolFacts,
  type CheckInProtocolFacts,
} from './workshop-check-in-protocol-facts.js';
import { assertOrderInSite } from './workshop-check-in-order.helpers.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';
import { embedWorkshopCheckInPdfMedia } from './workshop-pdf-check-in.assets.js';
import { WorkshopPdfRenderer } from './workshop-pdf.renderer.js';

export const CHECK_IN_PROTOCOL_ERROR_CODES = {
  NOT_COMPLETED: 'CHECK_IN_PROTOCOL_NOT_COMPLETED',
  EMAIL_MISSING: 'CHECK_IN_PROTOCOL_EMAIL_MISSING',
  EMAIL_NOT_CONFIRMED: 'CHECK_IN_PROTOCOL_EMAIL_NOT_CONFIRMED',
  EMAIL_NOT_DELIVERED: 'CHECK_IN_PROTOCOL_EMAIL_NOT_DELIVERED',
  PDF_UNAVAILABLE: 'CHECK_IN_PROTOCOL_PDF_UNAVAILABLE',
} as const;

/** Check-ins signed before the request and commitments were frozen: print neither from the live order. */
function withoutCommitments(facts: CheckInProtocolFacts): CheckInProtocolFacts {
  return {
    ...facts,
    customer_request: null,
    pickup_promised_at: null,
    callback_phone: null,
    approval_limit_cents: null,
    loaner: null,
  };
}

/** The signed language wins over the customer's preferred one (AUT-3927). */
function protocolLanguage(
  snapshot: WorkshopCheckInEvidenceSnapshot,
  facts: CheckInProtocolFacts,
  tenant: { default_locale: DisplayLanguage } | null,
): DisplayLanguage {
  return (
    signedCheckInLanguage(snapshot) ??
    resolveCustomerDocumentLanguage(
      { preferred_language: facts.customer?.preferred_language ?? null },
      tenant?.default_locale ?? 'de',
    )
  );
}

type StoredCheckIn = {
  id: string;
  status: WorkshopCheckInStatus;
  snapshot_json: Prisma.JsonValue;
};

/** The protocol exists only for a signed check-in with its frozen evidence. */
function requireSignedCheckIn(checkIn: StoredCheckIn | null | undefined) {
  if (!checkIn) {
    throw new NotFoundException('Workshop check-in not found');
  }
  if (
    checkIn.status !== WorkshopCheckInStatus.COMPLETED ||
    !checkIn.snapshot_json
  ) {
    throw new ConflictException({
      code: CHECK_IN_PROTOCOL_ERROR_CODES.NOT_COMPLETED,
      message: 'The check-in protocol exists once the check-in is completed.',
    });
  }
  const snapshot =
    checkIn.snapshot_json as unknown as WorkshopCheckInEvidenceSnapshot;
  return { checkIn, snapshot };
}

function recipientFields(
  customer: {
    id: string;
    email: string | null;
    contact_email_ok: boolean;
  } | null,
) {
  return {
    customerId: customer?.id ?? null,
    email: customer?.email ?? null,
    emailConfirmed: customer?.contact_email_ok ?? false,
  };
}

@Injectable()
export class WorkshopCheckInProtocolService {
  private readonly logger = new Logger(WorkshopCheckInProtocolService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
    private readonly renderer: WorkshopPdfRenderer,
    private readonly consent: CustomerConsentService,
    private readonly providers: EmailProviderResolver,
    private readonly audit: AuditService,
    @Optional() private readonly brandingStorage?: DocumentBrandingAssetStorage,
  ) {}

  async renderPdf(orderId: string): Promise<{ filename: string; pdf: Buffer }> {
    const context = await this.loadCompletedCheckIn(orderId);
    return this.render(context);
  }

  /** Sends the protocol to the customer's current, confirmed address. Only ever on request. */
  async sendByEmail(orderId: string): Promise<{ sentTo: string }> {
    const context = await this.loadCompletedCheckIn(orderId);
    const recipient = await this.requireRecipient(context);
    const config = readNotificationDeliveryConfig();
    const decision = decideEmailDelivery({
      mode: config.mode,
      liveProvider: config.liveProvider,
      allowlist: config.allowlist,
      recipientEmail: recipient.email,
    });
    if (decision.action === 'suppress' || !config.fromAddress) {
      throw this.notDelivered();
    }
    SideEffectGuard.assertAllowed('EMAIL');

    const { filename, pdf, documentLocale, facts } = await this.render(context);
    const copy = getWorkshopCheckInProtocolCopy(documentLocale);
    const sender = facts.company?.name ?? context.orderNumber;
    try {
      await this.providers.resolve(decision.provider).send(
        {
          to: recipient.email,
          from: { email: config.fromAddress, name: sender },
          replyTo: facts.company?.email
            ? { email: facts.company.email, name: sender }
            : null,
          subject: copy.emailSubject(context.orderNumber),
          text: copy.emailBody(context.orderNumber, sender),
          tags: ['check-in-protocol'],
          attachments: [
            { filename, contentType: 'application/pdf', content: pdf },
          ],
        },
        {
          idempotencyKey: `check-in-protocol-${context.checkInId}-${Date.now()}`,
        },
      );
    } catch (error) {
      this.logger.warn(`Check-in protocol e-mail failed: ${String(error)}`);
      throw this.notDelivered();
    }
    await this.audit.recordTenantMutation({
      entityType: 'WorkshopCheckIn',
      entityId: context.checkInId,
      action: AuditLogAction.UPDATE,
      after: {
        event: 'CHECK_IN_PROTOCOL_EMAILED',
        customer_id: recipient.customerId,
        sentAt: new Date().toISOString(),
      },
    });
    return { sentTo: recipient.email };
  }

  private notDelivered(): UnprocessableEntityException {
    return new UnprocessableEntityException({
      code: CHECK_IN_PROTOCOL_ERROR_CODES.EMAIL_NOT_DELIVERED,
      message: 'The check-in protocol e-mail could not be delivered.',
    });
  }

  private async requireRecipient(context: {
    customerId: string | null;
    email: string | null;
    emailConfirmed: boolean;
    legalEntityId: string | null;
  }): Promise<{ customerId: string; email: string }> {
    const email = context.email?.trim() ?? '';
    if (!context.customerId || !isPlainEmailAddress(email)) {
      throw new UnprocessableEntityException({
        code: CHECK_IN_PROTOCOL_ERROR_CODES.EMAIL_MISSING,
        message: 'The customer has no usable e-mail address.',
      });
    }
    const allowed =
      context.emailConfirmed &&
      (
        await this.consent.evaluateCanContactForCustomer(
          context.customerId,
          'EMAIL',
          'ORDER_COMMUNICATION',
          context.legalEntityId ?? undefined,
        )
      ).allowed;
    if (!allowed) {
      throw new UnprocessableEntityException({
        code: CHECK_IN_PROTOCOL_ERROR_CODES.EMAIL_NOT_CONFIRMED,
        message:
          'The customer e-mail address is not confirmed for order communication.',
      });
    }
    return { customerId: context.customerId, email };
  }

  private async loadCompletedCheckIn(orderId: string) {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    await assertOrderInSite(this.prisma, tenantId, siteId, orderId);
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        order_number: true,
        customer: {
          select: { id: true, email: true, contact_email_ok: true },
        },
        site: { select: { legal_entity_id: true } },
        check_in: {
          select: { id: true, status: true, snapshot_json: true },
        },
      },
    });
    const { checkIn, snapshot } = requireSignedCheckIn(order?.check_in);
    const { customer, order_number, site } = order!;
    return {
      tenantId,
      siteId,
      orderId,
      orderNumber: order_number,
      checkInId: checkIn.id,
      snapshot,
      ...recipientFields(customer),
      legalEntityId: site?.legal_entity_id ?? null,
    };
  }

  private async render(
    context: Awaited<
      ReturnType<WorkshopCheckInProtocolService['loadCompletedCheckIn']>
    >,
  ) {
    const { tenantId, snapshot, orderNumber } = context;
    const facts =
      snapshot.protocol ??
      withoutCommitments(
        await loadCheckInProtocolFacts(this.prisma, {
          tenantId,
          siteId: context.siteId,
          orderId: context.orderId,
        }),
      );
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { default_locale: true },
    });
    const documentLocale = protocolLanguage(snapshot, facts, tenant);
    try {
      const embedded = await embedWorkshopCheckInPdfMedia(
        {
          mediaStorage: this.mediaStorage,
          prisma: this.prisma.client,
          tenantId,
          checkInId: context.checkInId,
        },
        snapshot,
      );
      const addenda = await loadCheckInProtocolAddenda({
        prisma: this.prisma,
        mediaStorage: this.mediaStorage,
        tenantId,
        checkInId: context.checkInId,
      });
      const branding = await resolveLegalEntityBrandingAndLogo(
        this.prisma,
        this.brandingStorage,
        tenantId,
        context.legalEntityId,
      );
      const pdf = await this.renderer.renderCheckInProtocol({
        tenantId,
        orderNumber,
        snapshot,
        facts,
        commitmentsRecorded: Boolean(snapshot.protocol),
        embedded,
        addenda,
        documentLocale,
        ...branding,
      });
      const safeNumber = orderNumber.replace(/[^a-zA-Z0-9._-]/g, '_');
      const prefix =
        documentLocale === 'de' ? 'annahmeprotokoll' : 'check-in-record';
      return {
        filename: `${prefix}-${safeNumber}.pdf`,
        pdf,
        documentLocale,
        facts,
      };
    } catch (error) {
      this.logger.error(`Check-in protocol render failed: ${String(error)}`);
      // A busy renderer or a logo that does not match keeps its own answer.
      if (error instanceof HttpException && error.getStatus() !== 500) {
        throw error;
      }
      throw new ServiceUnavailableException({
        code: CHECK_IN_PROTOCOL_ERROR_CODES.PDF_UNAVAILABLE,
        message: 'The check-in protocol PDF could not be generated.',
      });
    }
  }
}
