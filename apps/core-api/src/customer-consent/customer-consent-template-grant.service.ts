import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  type Customer,
  type CustomerConsent,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { readManifest } from '../settings/privacy-declaration/privacy-declaration-manifest.js';
import {
  resolveConsentActorMemberId,
  resolveConsentScope,
} from './customer-consent.controller-context.js';
import { isMarketingPurpose } from './customer-consent.purposes.js';
import { CustomerConsentService } from './customer-consent.service.js';
import type {
  ConsentTextDto,
  ConsentTextsResponseDto,
  RecordConsentGrantsDto,
  RecordConsentGrantsResponseDto,
} from './dto/customer-consent-grant.dto.js';

const FALLBACK_LANGUAGE = 'de';

type PublishedTemplate = {
  id: string;
  consent_text_version: string;
  pdf_sha256: string;
  texts: ConsentTextDto[];
};

type GrantContext = {
  tenantId: string;
  controllerId: string;
  actorMemberId: string | null;
  customer: Customer;
  template: PublishedTemplate;
};

function pairKey(pair: { purpose: string; channel: string }): string {
  return `${pair.purpose}:${pair.channel}`;
}

/** The marketing consent texts of a stored manifest: only fields with a purpose, a channel and a wording. */
function consentTexts(manifest: unknown): ConsentTextDto[] {
  return readManifest(manifest).flatMap((entry): ConsentTextDto[] => {
    const text = entry.text_snapshot.trim();
    if (entry.kind !== 'CONSENT' || !entry.purpose || !entry.channel) return [];
    if (!isMarketingPurpose(entry.purpose) || text === '') return [];
    return [{ purpose: entry.purpose, channel: entry.channel, text }];
  });
}

/** The template wording of every requested pair, each pair once; a pair without wording cannot be granted. */
function requestedTexts(
  template: PublishedTemplate,
  grants: RecordConsentGrantsDto['grants'],
): ConsentTextDto[] {
  const texts = new Map(template.texts.map((text) => [pairKey(text), text]));
  return [...new Set(grants.map(pairKey))].map((key) => {
    const text = texts.get(key);
    if (!text) {
      throw new BadRequestException(
        'The consent template has no text for this purpose and channel.',
      );
    }
    return text;
  });
}

/**
 * Staff grant of several marketing consents at once (AUT-2832). Wording and version are never taken from the client:
 * they are read from the published privacy declaration template of the controller and the customer's type, so the
 * stored proof always matches the stored text. All events are written in one transaction or none.
 */
@Injectable()
export class CustomerConsentTemplateGrantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly consent: CustomerConsentService,
    private readonly audit: AuditService,
  ) {}

  async getConsentTexts(
    customerId: string,
    controllerLegalEntityId?: string,
  ): Promise<ConsentTextsResponseDto> {
    const { tenantId, controllerId } = await resolveConsentScope(
      this.prisma,
      this.tenantContext,
      customerId,
      controllerLegalEntityId,
    );
    const customer = await this.loadCustomer(tenantId, customerId);
    const template = await this.publishedTemplate(
      tenantId,
      controllerId,
      customer,
    );
    return {
      templateVersionId: template?.id ?? null,
      textVersion: template?.consent_text_version ?? null,
      texts: template?.texts ?? [],
    };
  }

  async recordGrants(
    customerId: string,
    dto: RecordConsentGrantsDto,
  ): Promise<RecordConsentGrantsResponseDto> {
    const { tenantId, controllerId } = await resolveConsentScope(
      this.prisma,
      this.tenantContext,
      customerId,
      dto.controller_legal_entity_id,
    );
    const actorMemberId = await resolveConsentActorMemberId(
      this.prisma,
      this.tenantContext,
      tenantId,
      controllerId,
    );
    const customer = await this.loadCustomer(tenantId, customerId);
    const template = await this.publishedTemplate(
      tenantId,
      controllerId,
      customer,
    );
    if (!template || template.id !== dto.template_version_id) {
      throw new ConflictException(
        'The consent template changed. Reload and confirm the current text.',
      );
    }
    const texts = requestedTexts(template, dto.grants);
    const context: GrantContext = {
      tenantId,
      controllerId,
      actorMemberId,
      customer,
      template,
    };
    return this.prisma.$transaction((tx) =>
      this.writeGrants(tx, context, dto, texts),
    );
  }

  private async writeGrants(
    tx: Prisma.TransactionClient,
    context: GrantContext,
    dto: RecordConsentGrantsDto,
    texts: ConsentTextDto[],
  ): Promise<RecordConsentGrantsResponseDto> {
    const { tenantId, controllerId, customer } = context;
    await this.consent.ensureCommunicationStateRowInTx(
      tx,
      tenantId,
      controllerId,
      customer.id,
    );
    const state = await this.consent.lockCommunicationState(
      tx,
      tenantId,
      controllerId,
      customer.id,
    );
    // Checked under the lock: a retried request finds its own first event and writes nothing.
    const replay = await tx.customerConsent.findFirst({
      where: {
        tenant_id: tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: customer.id,
        idempotency_key: `${dto.idempotency_key}:${pairKey(texts[0])}`,
      },
      select: { id: true },
    });
    if (replay) return { revision: state.revision, recorded: texts.length };
    if (state.revision !== dto.expected_revision) {
      throw new ConflictException('Stale communication state revision.');
    }
    for (const text of texts) {
      await this.writeGrant(tx, context, dto.idempotency_key, text);
    }
    const revision = state.revision + texts.length;
    await tx.customerCommunicationState.update({
      where: { id: state.id },
      data: { revision },
    });
    return { revision, recorded: texts.length };
  }

  private async writeGrant(
    tx: Prisma.TransactionClient,
    context: GrantContext,
    idempotencyKey: string,
    text: ConsentTextDto,
  ): Promise<void> {
    const { tenantId, controllerId, customer, template } = context;
    const contactPoint = await this.consent.resolveContactPoint(
      tx,
      tenantId,
      customer,
      text.channel,
    );
    if (!contactPoint) {
      throw new BadRequestException({
        code: 'CONSENT_CONTACT_POINT_REQUIRED',
        message: 'Consent needs a contact address for this channel.',
      });
    }
    const ledger = {
      tenant_id: tenantId,
      controller_legal_entity_id: controllerId,
      customer_id: customer.id,
      channel: text.channel,
      purpose: text.purpose,
    };
    const last = await tx.customerConsent.findFirst({
      where: ledger,
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    const created = await tx.customerConsent.create({
      data: {
        ...ledger,
        id: randomUUID(),
        contact_point_id: contactPoint.id,
        status: 'GRANTED',
        basis: 'CONSENT',
        sequence: (last?.sequence ?? 0) + 1,
        occurred_at: new Date(),
        source: 'PROFILE',
        actor_member_id: context.actorMemberId,
        text_version: template.consent_text_version,
        text_language: customer.preferred_language ?? FALLBACK_LANGUAGE,
        text_snapshot: text.text,
        evidence: {
          template_version_id: template.id,
          pdf_sha256: template.pdf_sha256,
        },
        idempotency_key: `${idempotencyKey}:${pairKey(text)}`,
        retain_until: null,
      },
    });
    await this.auditCreated(tx, created);
  }

  private auditCreated(
    tx: Prisma.TransactionClient,
    created: CustomerConsent,
  ): Promise<void> {
    return this.audit.recordTenantMutation(
      {
        entityType: 'CustomerConsent',
        entityId: created.id,
        action: AuditLogAction.CREATE,
        after: {
          id: created.id,
          purpose: created.purpose,
          channel: created.channel,
          status: created.status,
          sequence: created.sequence,
          source: created.source,
          text_version: created.text_version,
        },
        source: 'customer-consent.recordGrants',
      },
      tx,
    );
  }

  private loadCustomer(
    tenantId: string,
    customerId: string,
  ): Promise<Customer> {
    return this.prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenantId, id: customerId },
    });
  }

  private async publishedTemplate(
    tenantId: string,
    controllerId: string,
    customer: Customer,
  ): Promise<PublishedTemplate | null> {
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
        select: {
          id: true,
          consent_text_version: true,
          pdf_sha256: true,
          field_manifest: true,
        },
      });
    if (!version) return null;
    const { field_manifest, ...template } = version;
    return { ...template, texts: consentTexts(field_manifest) };
  }
}
