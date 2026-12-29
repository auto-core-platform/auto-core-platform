import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { EstimateRealtimeService } from '../dashboard-realtime/estimate-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RevokeWorkshopEstimateDecisionDto } from './dto/revoke-workshop-estimate-decision.dto.js';
import type { WorkshopEstimateVersionDetailDto } from './dto/workshop-estimate-response.dto.js';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import {
  restorePayerApprovalInTx,
  type PayerBefore,
} from './workshop-estimate-phone-payer.js';
import { createEstimateRevisionInTx } from './workshop-estimate-revision.command.js';
import {
  resolveActorUserId,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import { WorkshopEstimateService } from './workshop-estimate.service.js';

/** A completed order, and everything after it, keeps its decision. */
const ORDER_STATUSES_WITHOUT_CHANGE: readonly WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
];

/** The channels on which the customer approved on their own, not through an advisor. */
const CUSTOMER_OWN_CHANNELS: readonly EstimateApprovalChannel[] = [
  EstimateApprovalChannel.LINK,
  EstimateApprovalChannel.AUTOSIGN,
];

function decisionChanged(): ConflictException {
  return new ConflictException({
    code: 'ESTIMATE_DECISION_CHANGED',
    message: 'The decision was changed meanwhile. Reload the estimate.',
  });
}

/**
 * AUT-3892: staff withdraw a recorded decision until the order is completed. One transaction marks the evidence row
 * as revoked, puts the version back to SENT and writes the audit row. Nothing is sent to the customer. A phone
 * approval of a never sent version (AUT-4737) opens a new draft instead and restores the payer approval.
 */
@Injectable()
export class WorkshopEstimateRevocationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkshopEstimateService)
    private readonly estimates: WorkshopEstimateService,
    @Inject(EstimateRealtimeService)
    private readonly estimateRealtime: EstimateRealtimeService,
  ) {}

  async revoke(
    versionId: string,
    dto: RevokeWorkshopEstimateDecisionDto,
  ): Promise<WorkshopEstimateVersionDetailDto> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    await this.prisma.$transaction((tx) =>
      this.writeRevocation(tx, scope, versionId, dto, actorUserId),
    );
    await this.estimateRealtime.emitVersion(scope.tenantId, versionId);
    return this.estimates.getVersion(versionId);
  }

  private async writeRevocation(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    versionId: string,
    dto: RevokeWorkshopEstimateDecisionDto,
    actorUserId: string,
  ): Promise<void> {
    const { tenantId } = scope;
    const { validUntil, orderId } = await this.assertVersionChangeable(
      tx,
      scope,
      versionId,
    );
    const approval = await tx.workshopEstimateApproval.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionId,
        revoked_at: null,
      },
      select: {
        id: true,
        channel: true,
        decision: true,
        without_send: true,
        payer_before: true,
      },
    });
    if (!approval || approval.id !== dto.approval_id) {
      throw decisionChanged();
    }
    const byCustomer = dto.revoked_by_customer === true;
    assertCustomerRevocation(approval, byCustomer);
    const revokedAt = new Date();
    const revoked = await tx.workshopEstimateApproval.updateMany({
      where: { id: approval.id, tenant_id: tenantId, revoked_at: null },
      data: {
        revoked_at: revokedAt,
        revoked_by_user_id: actorUserId,
        revoke_reason: dto.reason,
        revoked_by_customer: byCustomer,
      },
    });
    const reopened = await tx.workshopEstimateVersion.updateMany({
      where: {
        id: versionId,
        tenant_id: tenantId,
        status: {
          in: [
            WorkshopEstimateStatus.APPROVED,
            WorkshopEstimateStatus.DECLINED,
          ],
        },
      },
      // A never sent version (AUT-4737) must not wait as sent: it is replaced by a new draft below.
      // Otherwise no expiry while it waits again: a version past its validity would turn EXPIRED at once
      // and could never take the corrected decision. The customer link keeps its own end (`expires_at`).
      data: approval.without_send
        ? { status: WorkshopEstimateStatus.SUPERSEDED }
        : { status: WorkshopEstimateStatus.SENT, valid_until: null },
    });
    if (revoked.count !== 1 || reopened.count !== 1) {
      throw decisionChanged();
    }
    if (approval.without_send) {
      await createEstimateRevisionInTx(tx, scope, orderId);
      const before = approval.payer_before as PayerBefore | null;
      if (before) await restorePayerApprovalInTx(tx, scope, orderId, before);
    }
    // A used link would otherwise show the next decision as the customer's own answer.
    await tx.workshopEstimateApprovalToken.updateMany({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionId,
        consumed_at: { not: null },
        invalidated_at: null,
      },
      data: { invalidated_at: revokedAt },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopEstimateApproval',
        entityId: approval.id,
        action: AuditLogAction.UPDATE,
        actorUserId,
        source: 'workshop-estimate-revocation',
        before: {
          workshop_estimate_version_id: versionId,
          decision: approval.decision,
          channel: approval.channel,
          valid_until: validUntil?.toISOString() ?? null,
        },
        after: {
          revoked_at: revokedAt.toISOString(),
          revoked_by_user_id: actorUserId,
          revoke_reason: dto.reason,
          revoked_by_customer: byCustomer,
        },
      },
      tx,
    );
  }

  /** The order row stays locked, so a completion or a second change runs after this one. */
  private async assertVersionChangeable(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    versionId: string,
  ): Promise<{ validUntil: Date | null; orderId: string }> {
    const version = await tx.workshopEstimateVersion.findFirst({
      where: {
        id: versionId,
        tenant_id: scope.tenantId,
        estimate: { site_id: scope.siteId },
      },
      select: { estimate: { select: { workshop_order_id: true } } },
    });
    if (!version) {
      throw new NotFoundException('Workshop estimate version not found');
    }
    const orderId = version.estimate.workshop_order_id;
    await lockWorkshopOrderForUpdate(tx, scope.tenantId, orderId);
    const order = await tx.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: scope.tenantId },
      select: { status: true },
    });
    if (ORDER_STATUSES_WITHOUT_CHANGE.includes(order.status)) {
      throw new ConflictException({
        code: 'ESTIMATE_DECISION_ORDER_COMPLETED',
        message:
          'The order is completed. The decision can no longer be changed.',
      });
    }
    // Read after the lock: a newer version may have been created while waiting.
    const current = await tx.workshopEstimateVersion.findFirst({
      where: { id: versionId, tenant_id: scope.tenantId },
      select: { is_latest: true, valid_until: true, declined_task_ids: true },
    });
    if (!current?.is_latest) {
      throw new ConflictException({
        code: 'ESTIMATE_DECISION_NOT_LATEST',
        message:
          'There is a newer version of this estimate. Only its decision can be changed.',
      });
    }
    // AUT-3886: the declined tasks' lines left the order with the decision; only a new version brings them back.
    if (current.declined_task_ids.length > 0) {
      throw new ConflictException({
        code: 'ESTIMATE_DECISION_PARTIAL',
        message:
          'Declined work was removed from the order. Send a new version instead of changing this decision.',
      });
    }
    return { validUntil: current.valid_until, orderId };
  }
}

function assertCustomerRevocation(
  approval: {
    channel: EstimateApprovalChannel;
    decision: EstimateApprovalDecision;
  },
  byCustomer: boolean,
): void {
  if (
    !byCustomer &&
    approval.decision === EstimateApprovalDecision.APPROVED &&
    CUSTOMER_OWN_CHANNELS.includes(approval.channel)
  ) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_CUSTOMER_REVOCATION_REQUIRED',
      message:
        'The customer approved this over a link. It can only be changed when the customer withdraws it.',
    });
  }
}
