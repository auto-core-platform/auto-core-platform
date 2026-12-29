import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  EstimateApprovalDecision,
  Prisma,
  WorkshopApproverKind,
  WorkshopEstimateStatus,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { WorkshopEstimateConfirmationService } from './workshop-estimate-confirmation.service.js';
import {
  partialApprovalOf,
  type WorkshopEstimatePartialApprovalService,
} from './workshop-estimate-partial-approval.service.js';
import { createEstimateForOrderInTx } from './workshop-estimate-create.command.js';
import {
  appendEstimateDecisionDomainEvent,
  buildAdvisorApprovalData,
  resolveAdvisorDecidedAt,
  type AdvisorDecisionChannel,
} from './workshop-estimate-decision.helpers.js';
import { assertOrderOpenForDecision } from './workshop-estimate-order-closed.js';
import {
  PAYER_APPROVAL_FIELDS,
  toPayerBefore,
  type PayerBefore,
} from './workshop-estimate-phone-payer.js';
import { createEstimateRevisionInTx } from './workshop-estimate-revision.command.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import { commitSendVersionInTx } from './workshop-estimate-send.transaction.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import type { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';

export type PhoneApprovalInput = {
  orderId: string;
  /** The gross total the dialog showed; a different total now refuses the approval. */
  expectedTotalGross: string;
  /** The amount agreed on the phone, at least the total. */
  amountGross: string;
  customerName: string;
  channel: AdvisorDecisionChannel;
  decidedAt?: string;
  note?: string;
  /** Required when the payer approves for the order (AUT-4588). */
  approvalNumber?: string;
};

export type PhoneApprovalDeps = {
  outbox: NotificationOutboxService;
  signatures?: WorkshopEstimateSignatureService;
  audit: AuditService;
  domainEventStore: DomainEventStoreService;
  confirmations: WorkshopEstimateConfirmationService;
  partialApprovals: WorkshopEstimatePartialApprovalService;
  traceId: string | undefined;
};

export function estimateTotalChanged(totalGross: string): ConflictException {
  return new ConflictException({
    code: 'ESTIMATE_TOTAL_CHANGED',
    message: 'The estimate total changed. Check the new amount.',
    current_total_gross: totalGross,
  });
}

/** The draft to freeze: the open one, else a new first version or revision of the order. */
async function ensureDraftVersion(
  tx: Prisma.TransactionClient,
  scope: EstimateScope,
  orderId: string,
): Promise<string> {
  const latest = await tx.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: scope.tenantId,
      estimate: { workshop_order_id: orderId, site_id: scope.siteId },
    },
    orderBy: { version: 'desc' },
    select: { id: true, status: true },
  });
  if (latest?.status === WorkshopEstimateStatus.DRAFT) return latest.id;
  if (latest) return createEstimateRevisionInTx(tx, scope, orderId);
  const estimateId = await createEstimateForOrderInTx(tx, scope, orderId);
  const created = await tx.workshopEstimateVersion.findFirstOrThrow({
    where: { tenant_id: scope.tenantId, estimate_id: estimateId },
    select: { id: true },
  });
  return created.id;
}

/** AUT-4588: the payer's approval number, and the payer's approval as the order keeps it. */
async function recordPayerApproval(
  tx: Prisma.TransactionClient,
  scope: EstimateScope,
  input: PhoneApprovalInput,
  decidedAt: Date,
): Promise<PayerBefore | undefined> {
  const order = await tx.workshopOrder.findFirst({
    where: {
      id: input.orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    select: { approver_kind: true, ...PAYER_APPROVAL_FIELDS },
  });
  if (order?.approver_kind !== WorkshopApproverKind.PAYER) return;
  if (!input.approvalNumber) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_APPROVAL_NUMBER_REQUIRED',
      message: 'The approval number of the payer is required.',
    });
  }
  const amountCents = new Prisma.Decimal(input.amountGross).times(100);
  const limit = order.payer_approval_limit_cents;
  const recordedAt = new Date();
  await tx.workshopOrder.updateMany({
    where: {
      id: input.orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    data: {
      payer_approval_number: input.approvalNumber,
      payer_approval_name: input.customerName,
      payer_approval_date: decidedAt,
      payer_approval_recorded_at: recordedAt,
      ...(limit !== null && amountCents.greaterThan(limit)
        ? { payer_approval_limit_cents: amountCents.toNumber() }
        : {}),
    },
  });
  return toPayerBefore(order, recordedAt);
}

/**
 * AUT-4737: the customer said yes on the phone. One transaction freezes the current version without sending it,
 * writes the approval evidence, the audit row and the domain event, and queues the confirmation mail.
 */
export async function freezeAndApproveByPhoneInTx(
  tx: Prisma.TransactionClient,
  deps: PhoneApprovalDeps,
  scope: EstimateScope,
  actorUserId: string,
  input: PhoneApprovalInput,
): Promise<{
  versionId: string;
  totalGross: string;
  confirmationId: string | null;
}> {
  const { tenantId } = scope;
  await assertOrderOpenForDecision(tx, tenantId, input.orderId);
  const decidedAt = resolveAdvisorDecidedAt(input.decidedAt, null, new Date());
  const versionId = await ensureDraftVersion(tx, scope, input.orderId);
  await commitSendVersionInTx(tx, {
    scope,
    versionId,
    options: { notifyCustomerByEmail: false },
    approvalBaseUrl: null,
    sentByUserId: actorUserId,
    outbox: deps.outbox,
    signatures: deps.signatures,
    unsent: true,
  });
  const version = await tx.workshopEstimateVersion.findFirstOrThrow({
    where: { id: versionId, tenant_id: tenantId },
    select: {
      total_gross: true,
      snapshot_sha256: true,
      pdf_sha256: true,
      legal_text_version: true,
      legal_text_sha256: true,
      snapshot: true,
    },
  });
  const totalGross = version.total_gross?.toFixed(2) ?? '0.00';
  if (!new Prisma.Decimal(input.expectedTotalGross).equals(totalGross)) {
    throw estimateTotalChanged(totalGross);
  }
  if (new Prisma.Decimal(input.amountGross).lessThan(totalGross)) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_AMOUNT_MISMATCH',
      message: `The amount agreed (${input.amountGross}) is below the estimate total (${totalGross}).`,
      expected_amount_gross: totalGross,
    });
  }
  const payerBefore = await recordPayerApproval(tx, scope, input, decidedAt);

  const decision = EstimateApprovalDecision.APPROVED;
  const approval = await tx.workshopEstimateApproval.create({
    data: {
      ...buildAdvisorApprovalData({
        tenantId,
        versionId,
        version,
        decision,
        channel: input.channel,
        decidedAt,
        amountGross: input.amountGross,
        reaction: 'AGREED',
        note: input.note ?? null,
        customerName: input.customerName,
        recordedByUserId: actorUserId,
      }),
      without_send: true,
      payer_before: payerBefore,
    },
    select: { id: true },
  });
  await deps.audit.recordTenantMutation(
    {
      entityType: 'WorkshopEstimateApproval',
      entityId: approval.id,
      action: AuditLogAction.CREATE,
      actorUserId,
      source: 'workshop-estimate-phone-approval',
      after: {
        workshop_estimate_version_id: versionId,
        decision,
        channel: input.channel,
        decided_at: decidedAt.toISOString(),
        amount_quoted_gross: input.amountGross,
        content_sha256: version.snapshot_sha256,
        customer_name: input.customerName,
        note: input.note ?? null,
        without_send: true,
        recorded_by_user_id: actorUserId,
      },
    },
    tx,
  );
  // AUT-3886: the yes covers the whole estimate, so work declined before is open work again.
  await deps.partialApprovals.applyInTx(tx, {
    tenantId,
    siteId: scope.siteId,
    orderId: input.orderId,
    versionId,
    decidedAt,
    selection: partialApprovalOf(
      version.snapshot as unknown as WorkshopEstimateSnapshot,
      undefined,
    ),
    approved: true,
    actorUserId,
  });
  await appendEstimateDecisionDomainEvent(tx, {
    tenantId,
    siteId: scope.siteId,
    approvalId: approval.id,
    versionId,
    workshopOrderId: input.orderId,
    decision,
    decidedAt,
    traceId: deps.traceId ?? approval.id,
    domainEventStore: deps.domainEventStore,
  });
  const confirmation = await deps.confirmations.queueInTx(tx, {
    tenantId,
    versionId,
    approvalId: approval.id,
    channel: input.channel,
    approvedAt: decidedAt,
  });
  return { versionId, totalGross, confirmationId: confirmation?.id ?? null };
}
