import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertEstimateFollowUpAllowed } from '../follow-up/follow-up.service.js';
import { estimateFollowUpCallBlockReason } from './workshop-estimate-follow-up-call.js';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';

/** Result of "Kunde will keine Anrufe": when and by whom the customer was blocked. */
export type EstimateNoCallsResult = {
  customer_id: string;
  blocked_at: string;
  blocked_by_member_id: string | null;
};

/**
 * Call rules of the estimate follow-up (AUT-2539): a follow-up call needs an allowed contact state for the
 * KVA_FOLLOW_UP purpose, an estimate the customer asked for, and a version still inside its window.
 */
@Injectable()
export class WorkshopEstimateFollowUpCallService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly consent: CustomerConsentService,
  ) {}

  /** Refuses (409 `ESTIMATE_FOLLOW_UP_CALL_NOT_ALLOWED`) a follow-up call the rules above do not allow. */
  async assertCallAllowed(
    versionId: string,
    now: Date = new Date(),
  ): Promise<void> {
    const version = await this.loadVersion(versionId);
    assertEstimateFollowUpAllowed(version.status);
    const states = await this.consent.loadPhoneContactStateByCustomerIds(
      version.tenantId,
      version.customerId ? [version.customerId] : [],
      version.siteId,
    );
    const reason = estimateFollowUpCallBlockReason({
      state: version.customerId
        ? (states.get(version.customerId) ?? 'UNKNOWN')
        : 'BLOCKED',
      requestedByCustomer: version.requestedByCustomer,
      valid_until: version.validUntil,
      created_at: version.createdAt,
      now,
    });
    if (reason) {
      throw new ConflictException({
        code: 'ESTIMATE_FOLLOW_UP_CALL_NOT_ALLOWED',
        message: 'A follow-up call is not allowed for this estimate.',
        reason,
      });
    }
  }

  /** "Kunde will keine Anrufe": blocks the phone contact of the customer at once, audited with date and member. */
  async blockCustomerCalls(versionId: string): Promise<EstimateNoCallsResult> {
    const version = await this.loadVersion(versionId);
    if (!version.customerId) {
      throw new ConflictException({
        code: 'ESTIMATE_NO_CUSTOMER',
        message: 'The estimate has no customer.',
      });
    }
    const customerId = version.customerId;
    const user = this.tenantContext.getAuthenticatedUser();
    const member = user?.userId
      ? await this.prisma.tenantMember.findFirst({
          where: {
            tenant_id: version.tenantId,
            user: { firebaseUid: user.userId },
          },
          select: { id: true },
        })
      : null;
    const blockedAt = new Date();
    await this.prisma.$transaction((tx) =>
      this.consent.blockPhoneContact({
        tenantId: version.tenantId,
        customerId,
        actorMemberId: member?.id ?? null,
        actorUserId: user?.userId ?? null,
        tx,
      }),
    );
    return {
      customer_id: customerId,
      blocked_at: blockedAt.toISOString(),
      blocked_by_member_id: member?.id ?? null,
    };
  }

  private async loadVersion(versionId: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const row = await this.prisma.workshopEstimateVersion.findFirst({
      where: {
        id: versionId,
        tenant_id: tenantId,
        estimate: { site_id: siteId },
      },
      select: {
        status: true,
        valid_until: true,
        createdAt: true,
        estimate: {
          select: {
            requested_by_customer: true,
            workshop_order: {
              select: {
                customer_id: true,
                approver_kind: true,
                customer: { select: { id: true } },
                bill_to_customer: { select: { id: true } },
                approver_customer: { select: { id: true } },
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Estimate version not found.');
    return {
      tenantId,
      siteId,
      status: row.status,
      validUntil: row.valid_until,
      createdAt: row.createdAt,
      requestedByCustomer: row.estimate.requested_by_customer,
      // AUT-4588: the call goes to whoever got the estimate, not to the driver.
      customerId:
        resolveEstimateRecipient(row.estimate.workshop_order)?.id ??
        row.estimate.workshop_order.customer_id,
    };
  }
}
