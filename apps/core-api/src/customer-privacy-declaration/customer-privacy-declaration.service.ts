import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AutosignConnection,
  Customer,
  PrivacyDeclarationTemplateVersion,
  SignatureRequest,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertCustomerInTenant,
  resolveConsentActorMemberId,
  resolveControllerLegalEntityId,
} from '../customer-consent/customer-consent.controller-context.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import { isTerminalSignatureStatus } from '../signature/signature-status.js';
import type {
  CreatePrivacyDeclarationSignatureRequestDto,
  PrivacyDeclarationRequestDto,
  PrivacyDeclarationsResponseDto,
} from './customer-privacy-declaration.dto.js';
import {
  buildPrivacyDeclarationsOverview,
  toPrivacyDeclarationRequestDto,
} from './privacy-declaration-overview.js';

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;

/**
 * Routes of the privacy declaration signature (ADR-0049 §8.1): request one for a customer and read the receipts,
 * requests and "Neue Fassung offen" state per controller. The ledger write-back lives in the subject handler.
 */
@Injectable()
export class CustomerPrivacyDeclarationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly requests: SignatureRequestService,
  ) {}

  async createSignatureRequest(
    customerId: string,
    dto: CreatePrivacyDeclarationSignatureRequestDto,
    idempotencyKey: string | undefined,
  ): Promise<PrivacyDeclarationRequestDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.loadCustomer(tenantId, customerId);
    const controllerId = await resolveControllerLegalEntityId(
      this.prisma,
      tenantId,
      dto.controllerLegalEntityId,
    );
    await resolveConsentActorMemberId(
      this.prisma,
      this.tenantContext,
      tenantId,
      controllerId,
    );
    const replay = await this.findReplay(tenantId, idempotencyKey, customerId);
    if (replay) return toPrivacyDeclarationRequestDto(replay);
    const version = await this.publishedVersion(
      tenantId,
      controllerId,
      customer,
    );
    const connection = await this.usableConnection(tenantId, controllerId);
    const recipientEmail = this.recipientEmail(customer, dto);
    const siteId = await this.siteContext.getSiteId();
    if (dto.workshopOrderId) {
      await this.assertOrderInSite(tenantId, siteId, dto.workshopOrderId);
    }
    const actorUserId = this.tenantContext.getAuthenticatedUser()?.userId;
    const created = await this.createReplacing({
      tenantId,
      siteId,
      controllerId,
      connection,
      customer,
      version,
      dto,
      recipientEmail,
      idempotencyKey,
      actorUserId: await this.resolveUserId(actorUserId),
    });
    await this.requests.enqueueDispatch(created);
    return toPrivacyDeclarationRequestDto(created);
  }

  async getDeclarations(
    customerId: string,
    controllerLegalEntityId?: string,
  ): Promise<PrivacyDeclarationsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.loadCustomer(tenantId, customerId);
    const controllerIds = await this.readableControllerIds(
      tenantId,
      controllerLegalEntityId,
    );
    return buildPrivacyDeclarationsOverview(
      this.prisma,
      tenantId,
      customer,
      controllerIds,
    );
  }

  /** Same controller and site guard as the consent reads: an explicit controller must be allowed (403), otherwise only allowed ones are listed. */
  private async readableControllerIds(
    tenantId: string,
    requested: string | undefined,
  ): Promise<string[]> {
    if (requested) {
      const controllerId = await resolveControllerLegalEntityId(
        this.prisma,
        tenantId,
        requested,
      );
      await this.assertControllerAccess(tenantId, controllerId);
      return [controllerId];
    }
    const entities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    });
    const allowed: string[] = [];
    for (const entity of entities) {
      try {
        await this.assertControllerAccess(tenantId, entity.id);
        allowed.push(entity.id);
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
      }
    }
    return allowed;
  }

  private async assertControllerAccess(
    tenantId: string,
    controllerId: string,
  ): Promise<void> {
    await resolveConsentActorMemberId(
      this.prisma,
      this.tenantContext,
      tenantId,
      controllerId,
    );
  }

  private async loadCustomer(
    tenantId: string,
    customerId: string,
  ): Promise<Customer> {
    await assertCustomerInTenant(this.prisma, tenantId, customerId);
    return this.prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenantId, id: customerId },
    });
  }

  /** A repeated click with the same key returns the first request; the same key for another customer is a conflict. */
  private async findReplay(
    tenantId: string,
    idempotencyKey: string | undefined,
    customerId: string,
  ): Promise<SignatureRequest | null> {
    if (!idempotencyKey) return null;
    const existing = await this.prisma.signatureRequest.findFirst({
      where: { tenant_id: tenantId, client_request_key: idempotencyKey },
    });
    if (!existing) return null;
    if (existing.kind !== KIND || existing.customer_id !== customerId) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'This Idempotency-Key belongs to another request.',
      });
    }
    return existing;
  }

  private async publishedVersion(
    tenantId: string,
    controllerId: string,
    customer: Customer,
  ): Promise<PrivacyDeclarationTemplateVersion> {
    const version =
      await this.prisma.privacyDeclarationTemplateVersion.findFirst({
        where: {
          tenant_id: tenantId,
          status: 'PUBLISHED',
          template: {
            legal_entity_id: controllerId,
            customer_type: customer.type,
          },
        },
      });
    if (!version) {
      throw new ConflictException({
        code: 'PRIVACY_TEMPLATE_NOT_PUBLISHED',
        message:
          'No published privacy declaration exists for this customer type.',
      });
    }
    return version;
  }

  private async usableConnection(
    tenantId: string,
    controllerId: string,
  ): Promise<AutosignConnection> {
    const connection = await this.prisma.autosignConnection.findFirst({
      where: {
        tenant_id: tenantId,
        legal_entity_id: controllerId,
        enabled: true,
        retired_at: null,
      },
    });
    if (!connection?.enabled_kinds.includes(KIND)) {
      throw new ConflictException({
        code: 'AUTOSIGN_NOT_CONFIGURED',
        message: 'autosign is not set up for privacy declarations.',
      });
    }
    return connection;
  }

  private recipientEmail(
    customer: Customer,
    dto: CreatePrivacyDeclarationSignatureRequestDto,
  ): string | undefined {
    if (dto.channel !== 'LINK_EMAIL') return undefined;
    const email = dto.recipientEmail ?? customer.email ?? undefined;
    if (!email) {
      throw new BadRequestException({
        code: 'PRIVACY_RECIPIENT_EMAIL_REQUIRED',
        message: 'A link by email needs a recipient email.',
      });
    }
    return email;
  }

  private async assertOrderInSite(
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<void> {
    const order = await this.prisma.workshopOrder.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, id: orderId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('Workshop order not found.');
  }

  private async resolveUserId(
    firebaseUid: string | undefined,
  ): Promise<string | null> {
    if (!firebaseUid) return null;
    const user = await this.prisma.user.findUnique({
      where: { firebaseUid },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  /** At most one open request per (customer, controller): the old one becomes `REPLACED`, the new one is created. */
  private async createReplacing(input: {
    tenantId: string;
    siteId: string;
    controllerId: string;
    connection: AutosignConnection;
    customer: Customer;
    version: PrivacyDeclarationTemplateVersion;
    dto: CreatePrivacyDeclarationSignatureRequestDto;
    recipientEmail: string | undefined;
    idempotencyKey: string | undefined;
    actorUserId: string | null;
  }): Promise<SignatureRequest> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const open = await tx.signatureRequest.findMany({
          where: {
            tenant_id: input.tenantId,
            kind: KIND,
            customer_id: input.customer.id,
            legal_entity_id: input.controllerId,
          },
        });
        const previous = open.find(
          (request) => !isTerminalSignatureStatus(request.status),
        );
        if (previous) {
          await this.requests.cancelInTx(
            tx,
            previous,
            'REPLACED',
            input.actorUserId,
          );
        }
        return this.requests.createInTx(tx, {
          tenantId: input.tenantId,
          siteId: input.siteId,
          legalEntityId: input.controllerId,
          connectionId: input.connection.id,
          kind: KIND,
          customerId: input.customer.id,
          privacyTemplateVersionId: input.version.id,
          workshopOrderId: input.dto.workshopOrderId,
          channel: input.dto.channel,
          targetClientId:
            input.dto.channel === 'TABLET' ? input.dto.clientId : undefined,
          recipientEmail: input.recipientEmail,
          documentSha256: input.version.pdf_sha256,
          clientRequestKey: input.idempotencyKey,
          replacesRequestId: previous?.id,
          createdByUserId: input.actorUserId,
        });
      });
    } catch (error) {
      if (!isUniqueViolation(error) || !input.idempotencyKey) throw error;
      // A concurrent click with the same key won the race: its request is the answer.
      const winner = await this.findReplay(
        input.tenantId,
        input.idempotencyKey,
        input.customer.id,
      );
      if (winner) return winner;
      throw error;
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
