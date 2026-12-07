import { ConflictException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';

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

/**
 * AUT-2023: an order must not be completed or invoiced while its estimate (KVA)
 * was never approved by the customer. The advisor either records the approval
 * first or proceeds with a reason, which is kept in the audit trail of the order.
 * Orders without an estimate, or with an approved version, pass untouched; once
 * a reason was recorded for the order, later steps (invoice draft) pass too.
 */
export async function assertEstimateApprovedOrAcknowledged(
  tx: Prisma.TransactionClient,
  params: EstimateGateParams,
): Promise<void> {
  const { tenantId, orderId, actor } = params;
  const estimate = await tx.workshopEstimate.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: {
      estimate_number: true,
      versions: {
        orderBy: { version: 'desc' },
        select: { status: true },
      },
    },
  });
  if (!estimate || estimate.versions.length === 0) {
    return;
  }
  if (
    estimate.versions.some(
      (version) => version.status === WorkshopEstimateStatus.APPROVED,
    )
  ) {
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
      actor_email: actor?.email ?? null,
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
