import { ConflictException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
import { loadApprovalLimitCheck } from './workshop-approval-limit.js';
import { assertExtraWorkConfirmed } from './workshop-estimate-extra-work.js';

export const ESTIMATE_NOT_APPROVED_CODE = 'WORKSHOP_ESTIMATE_NOT_APPROVED';
export const ESTIMATE_OVERRIDE_AUDIT_SOURCE =
  'workshop-estimate-not-approved-override';
export const ESTIMATE_OVERRIDE_REASON_MAX_LENGTH = 500;

export type EstimateGateActor = {
  userId?: string | null;
  email?: string | null;
  role?: string | null;
};

export type EstimateGateParams = {
  tenantId: string;
  orderId: string;
  /** Free-text reason of an advisor who proceeds without customer approval. */
  overrideReason?: string | null;
  actor?: EstimateGateActor;
};

function normalizeReason(reason: string | null | undefined): string | null {
  const trimmed = reason?.trim();
  return trimmed ? trimmed.slice(0, ESTIMATE_OVERRIDE_REASON_MAX_LENGTH) : null;
}

function findGateEstimate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
) {
  return tx.workshopEstimate.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: {
      estimate_number: true,
      site_id: true,
      versions: {
        orderBy: { version: 'desc' },
        select: {
          id: true,
          version: true,
          status: true,
          sent_at: true,
          updatedAt: true,
          approvals: {
            orderBy: { decided_at: 'desc' },
            take: 1,
            select: { decided_at: true },
          },
        },
      },
    },
  });
}

function assertExtraWorkOf(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  estimate: NonNullable<Awaited<ReturnType<typeof findGateEstimate>>>,
): Promise<void> {
  return assertExtraWorkConfirmed(tx, {
    tenantId,
    siteId: estimate.site_id,
    orderId,
    estimateNumber: estimate.estimate_number,
    versions: estimate.versions,
  });
}

/**
 * AUT-3871: the extra work check alone, for a draft that already exists (regenerate, issue). Whether a never approved
 * estimate was acknowledged was asked when the draft was created.
 */
export async function assertOrderExtraWorkConfirmed(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  const estimate = await findGateEstimate(tx, tenantId, orderId);
  const approved = estimate?.versions.some(
    (version) => version.status === WorkshopEstimateStatus.APPROVED,
  );
  if (estimate && approved) {
    await assertExtraWorkOf(tx, tenantId, orderId, estimate);
  }
}

/**
 * AUT-2023: an order must not be completed or invoiced while its estimate (KVA)
 * was never approved by the customer. The advisor either records the approval
 * first or proceeds with a reason, which is kept in the audit trail of the order.
 * Orders without an estimate pass; once a reason was recorded for the order, later steps (invoice draft) pass too.
 * AUT-3894: while no version was sent, the intake approval limit of the customer is the approval.
 * AUT-3871: with an approved version, declined or unconfirmed extra work stops the step instead, and no reason helps.
 */
export async function assertEstimateApprovedOrAcknowledged(
  tx: Prisma.TransactionClient,
  params: EstimateGateParams,
): Promise<void> {
  const { tenantId, orderId, actor } = params;
  const estimate = await findGateEstimate(tx, tenantId, orderId);
  if (!estimate || estimate.versions.length === 0) {
    return;
  }
  if (
    estimate.versions.some(
      (version) => version.status === WorkshopEstimateStatus.APPROVED,
    )
  ) {
    await assertExtraWorkOf(tx, tenantId, orderId, estimate);
    return;
  }
  const limit = await loadApprovalLimitCheck(tx, {
    tenantId,
    siteId: estimate.site_id,
    orderId,
    versions: estimate.versions,
  });
  if (limit?.covers_approval) {
    return;
  }

  const estimateStatus = estimate.versions[0].status;
  const reason = normalizeReason(params.overrideReason);
  if (!reason) {
    const alreadyAcknowledged = await tx.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'WorkshopOrder',
        entity_id: orderId,
        source: ESTIMATE_OVERRIDE_AUDIT_SOURCE,
      },
      select: { id: true },
    });
    if (alreadyAcknowledged) {
      return;
    }
    throw new ConflictException({
      code: ESTIMATE_NOT_APPROVED_CODE,
      message:
        'The estimate of this order was not approved by the customer. Record the approval or continue with a reason.',
      estimateNumber: estimate.estimate_number,
      estimateStatus,
    });
  }

  // A reason that is sent is always kept with its user, even if the order was acknowledged before.
  await tx.auditLog.create({
    data: {
      tenant_id: tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: orderId,
      action: AuditLogAction.UPDATE,
      actor_user_id: actor?.userId ?? null,
      actor_role: actor?.role ?? null,
      actor_type: AuditActorType.USER,
      source: ESTIMATE_OVERRIDE_AUDIT_SOURCE,
      after: {
        reason,
        estimate_number: estimate.estimate_number,
        estimate_status: estimateStatus,
      },
    },
  });
}
