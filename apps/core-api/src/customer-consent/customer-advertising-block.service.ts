import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { AuditLogAction, type Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  MARKETING_FLAGS,
  readMarketingContactFlags,
  readMarketingFlagDetails,
  withMarketingFlagRemoved,
  withMarketingFlagSet,
  type MarketingFlag,
} from '../customer/customer-marketing-flags.js';
import { customerNotFound } from '../customer/customer-not-found.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PROOF_SELECT,
  provenConsentsSince,
} from './customer-advertising-block.proof.js';
import type {
  AdvertisingBlockResponseDto,
  MarketingBlockStateDto,
  RemoveAdvertisingBlockDto,
} from './dto/customer-advertising-block.dto.js';
import { assertCustomerNotErased } from '../customer/customer-erased.js';

export const ADVERTISING_BLOCK_NOT_ACTIVE_CODE = 'ADVERTISING_BLOCK_NOT_ACTIVE';
export const ADVERTISING_BLOCK_EVIDENCE_REQUIRED_CODE =
  'ADVERTISING_BLOCK_EVIDENCE_REQUIRED';
export const PRIVACY_OBJECTION_EVIDENCE_REQUIRED_CODE =
  'PRIVACY_OBJECTION_EVIDENCE_REQUIRED';
export const ADVERTISING_BLOCK_CONSENT_INVALID_CODE =
  'ADVERTISING_BLOCK_CONSENT_INVALID';

type Removal = { reason: string | null; consentId: string | null };

/** mail_stop: a reason or a new proven consent. A privacy objection (Art. 21 GDPR) needs both. */
function assertRemovalEvidence(flag: MarketingFlag, removal: Removal): void {
  if (flag === 'privacy_objection') {
    if (!removal.reason || !removal.consentId) {
      throw new BadRequestException({
        code: PRIVACY_OBJECTION_EVIDENCE_REQUIRED_CODE,
        message:
          'Lifting a privacy objection needs a new proven consent and a reason.',
      });
    }
    return;
  }
  if (!removal.reason && !removal.consentId) {
    throw new BadRequestException({
      code: ADVERTISING_BLOCK_EVIDENCE_REQUIRED_CODE,
      message:
        'Removing the advertising block needs a reason or a new proven consent.',
    });
  }
}

/** The block counts from its own date; imports without one count from the creation of the customer. */
function blockedSince(
  customFields: unknown,
  flag: MarketingFlag,
  customerCreatedAt: Date,
): Date {
  const { setAt } = readMarketingFlagDetails(customFields, flag);
  return setAt ? new Date(setAt) : customerCreatedAt;
}

function auditFlags(customFields: unknown) {
  const flags = readMarketingContactFlags(customFields);
  return {
    mail_stop: flags.mailStop,
    privacy_objection: flags.privacyObjection,
  };
}

@Injectable()
export class CustomerAdvertisingBlockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly auditService: AuditService,
  ) {}

  async getState(customerId: string): Promise<AdvertisingBlockResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.prisma.customer.findFirst({
      where: { tenant_id: tenantId, id: customerId },
      select: { custom_fields: true, createdAt: true },
    });
    if (!customer) {
      throw customerNotFound();
    }
    const [mailStop, objection] = await Promise.all(
      MARKETING_FLAGS.map((flag) =>
        this.describeFlag(tenantId, customerId, customer, flag),
      ),
    );
    return {
      customer_id: customerId,
      mail_stop: mailStop,
      privacy_objection: objection,
    };
  }

  /** "Customer wants no advertising". Setting an already set block changes nothing. */
  async setAdvertisingBlock(
    customerId: string,
  ): Promise<AdvertisingBlockResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const actorId = await this.actorUserId();
    await this.prisma.$transaction(async (tx) => {
      const { custom_fields: before } = await this.lockCustomer(
        tx,
        tenantId,
        customerId,
      );
      if (readMarketingContactFlags(before).mailStop) {
        return;
      }
      const next = withMarketingFlagSet(before, 'mail_stop', {
        origin: 'PERSON',
        at: new Date(),
        by: actorId,
      });
      await this.writeFlags(tx, tenantId, customerId, {
        before,
        next: next as Prisma.InputJsonObject,
        audit: { origin: 'PERSON' },
        source: 'customer.advertising_block.set',
      });
    });
    return this.getState(customerId);
  }

  removeAdvertisingBlock(customerId: string, dto: RemoveAdvertisingBlockDto) {
    return this.removeFlag(customerId, 'mail_stop', dto);
  }

  liftPrivacyObjection(customerId: string, dto: RemoveAdvertisingBlockDto) {
    return this.removeFlag(customerId, 'privacy_objection', dto);
  }

  private async removeFlag(
    customerId: string,
    flag: MarketingFlag,
    dto: RemoveAdvertisingBlockDto,
  ): Promise<AdvertisingBlockResponseDto> {
    const removal: Removal = {
      reason: dto.reason?.trim() || null,
      consentId: dto.consent_event_id ?? null,
    };
    const tenantId = await this.tenantContext.getTenantId();
    const actorId = await this.actorUserId();
    await this.prisma.$transaction(async (tx) => {
      const customer = await this.lockCustomer(tx, tenantId, customerId);
      const before = customer.custom_fields;
      if (!readMarketingFlagDetails(before, flag).active) {
        throw new ConflictException({
          code: ADVERTISING_BLOCK_NOT_ACTIVE_CODE,
          message: 'This block is not active.',
        });
      }
      assertRemovalEvidence(flag, removal);
      if (removal.consentId) {
        const proofs = await this.loadProofs(
          tx,
          tenantId,
          customerId,
          blockedSince(before, flag, customer.createdAt),
        );
        if (!proofs.some((proof) => proof.id === removal.consentId)) {
          throw new BadRequestException({
            code: ADVERTISING_BLOCK_CONSENT_INVALID_CODE,
            message:
              'The consent is not a proven marketing consent recorded after the block.',
          });
        }
      }
      await this.writeFlags(tx, tenantId, customerId, {
        before,
        next: withMarketingFlagRemoved(before, flag, {
          at: new Date(),
          by: actorId,
          reason: removal.reason,
          consentId: removal.consentId,
        }),
        // The free text stays on the customer record; the audit field policy masks it here (AUT-2665).
        audit: {
          lift_reason: removal.reason,
          consent_event_id: removal.consentId,
        },
        source: `customer.${flag}.remove`,
      });
    });
    return this.getState(customerId);
  }

  /** A typed UPDATE holds the row lock until the transaction ends, so concurrent custom_fields writes are not lost. */
  private async lockCustomer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customerId: string,
  ) {
    const where = { id: customerId, tenant_id: tenantId };
    await tx.customer.updateMany({ where, data: { updatedAt: new Date() } });
    const customer = await tx.customer.findFirst({
      where,
      select: { custom_fields: true, createdAt: true },
    });
    if (!customer) {
      throw customerNotFound();
    }
    await assertCustomerNotErased(tx, tenantId, customerId);
    return customer;
  }

  private async writeFlags(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customerId: string,
    change: {
      before: unknown;
      next: Prisma.InputJsonObject;
      audit: Record<string, string | null>;
      source: string;
    },
  ): Promise<void> {
    await tx.customer.updateMany({
      where: { id: customerId, tenant_id: tenantId },
      data: { custom_fields: change.next },
    });
    await this.auditService.recordTenantMutation(
      {
        entityType: 'Customer',
        entityId: customerId,
        action: AuditLogAction.UPDATE,
        before: auditFlags(change.before),
        after: { ...auditFlags(change.next), ...change.audit },
        source: change.source,
      },
      tx,
    );
  }

  private async describeFlag(
    tenantId: string,
    customerId: string,
    customer: { custom_fields: unknown; createdAt: Date },
    flag: MarketingFlag,
  ): Promise<MarketingBlockStateDto> {
    const details = readMarketingFlagDetails(customer.custom_fields, flag);
    const proofs = details.active
      ? await this.loadProofs(
          this.prisma,
          tenantId,
          customerId,
          blockedSince(customer.custom_fields, flag, customer.createdAt),
        )
      : [];
    const [setByName, removedByName] = await Promise.all([
      this.userName(details.setBy),
      this.userName(details.removedBy),
    ]);
    return {
      active: details.active,
      origin: details.origin,
      set_at: details.setAt,
      set_by_name: setByName,
      removed_at: details.removedAt,
      removed_by_name: removedByName,
      removal_reason: details.removalReason,
      consent_event_id: proofs[0]?.id ?? null,
    };
  }

  private async loadProofs(
    db: Pick<Prisma.TransactionClient, 'customerConsent'>,
    tenantId: string,
    customerId: string,
    since: Date,
  ) {
    const rows = await db.customerConsent.findMany({
      where: { tenant_id: tenantId, customer_id: customerId },
      select: PROOF_SELECT,
    });
    return provenConsentsSince(rows, since);
  }

  private async actorUserId(): Promise<string | null> {
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!firebaseUid) {
      return null;
    }
    const user = await this.prisma.user.findUnique({
      where: { firebaseUid },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  private async userName(userId: string | null): Promise<string | null> {
    if (!userId) {
      return null;
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true },
    });
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
    return name || null;
  }
}
