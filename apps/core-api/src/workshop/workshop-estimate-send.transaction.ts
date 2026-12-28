import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  EstimateSendChannel,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
import type { SignatureRequest } from '@prisma/client';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { hashWorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { buildEstimateSnapshotInTx } from './workshop-estimate-snapshot-builder.js';
import { retainUntilAtSend } from './workshop-estimate-retention.helpers.js';
import {
  invalidateSupersededApprovalTokens,
  queueEstimateEmailInTx,
} from './workshop-estimate-email-queue.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import type { EstimateSendOptions } from './workshop-estimate-send.options.js';
import type { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';

export type CommitSendVersionParams = {
  scope: EstimateScope;
  versionId: string;
  options: EstimateSendOptions;
  approvalBaseUrl: string | null;
  sentByUserId: string | null;
  outbox: NotificationOutboxService;
  /** Cancels the open signature requests of superseded versions and creates the request of a signature send. */
  signatures?: WorkshopEstimateSignatureService;
  /** AUT-4737: freeze as approved on a phone call. The version is never marked as sent. */
  unsent?: boolean;
};

export type CommittedSend = {
  /** The queued approval-email outbox row, when the send emailed the link. */
  outboxId: string | null;
  /** The autosign request created together with the send, when the send was a signature send. */
  signatureRequest: SignatureRequest | null;
};

export async function commitSendVersionInTx(
  tx: Prisma.TransactionClient,
  params: CommitSendVersionParams,
): Promise<CommittedSend> {
  const {
    scope,
    versionId,
    options,
    approvalBaseUrl,
    sentByUserId,
    outbox,
    signatures,
  } = params;
  const version = await tx.workshopEstimateVersion.findFirst({
    where: {
      id: versionId,
      tenant_id: scope.tenantId,
      estimate: { site_id: scope.siteId },
    },
    select: {
      id: true,
      estimate_id: true,
      version: true,
      status: true,
      estimate: {
        select: { estimate_number: true, workshop_order_id: true },
      },
    },
  });
  if (!version) {
    throw new NotFoundException('Workshop estimate version not found');
  }
  if (version.status !== WorkshopEstimateStatus.DRAFT) {
    throw new ConflictException({
      code: 'ESTIMATE_NOT_DRAFT',
      message: 'Only a draft estimate version can be sent.',
    });
  }

  const {
    snapshot,
    totals,
    legalEntity,
    logo,
    order,
    customer,
    issuedAt,
    validFrom,
    validUntil,
  } = await buildEstimateSnapshotInTx(tx, {
    scope,
    version,
    mode: 'send',
    validUntilOverride: options.validUntilOverride,
  });
  // The order rows are locked now, so this total is exactly what would be frozen.
  assertExpectedTotal(options.expectedTotalGross, totals.total_gross);

  // The highest earlier version that really went out, whatever became of it (approved, declined, expired).
  const replaced =
    version.version > 1
      ? await tx.workshopEstimateVersion.findFirst({
          where: {
            tenant_id: scope.tenantId,
            estimate_id: version.estimate_id,
            version: { lt: version.version },
            sent_at: { not: null },
          },
          orderBy: { version: 'desc' },
          select: { version: true, sent_at: true },
        })
      : null;
  // A request of an older version can no longer be applied (ADR-0049 §4); a lazily expired version counts too.
  await signatures?.cancelSupersededInTx(tx, {
    tenantId: scope.tenantId,
    estimateId: version.estimate_id,
    keepVersionId: versionId,
    actorUserId: sentByUserId,
  });
  await tx.workshopEstimateVersion.updateMany({
    where: {
      tenant_id: scope.tenantId,
      estimate_id: version.estimate_id,
      status: WorkshopEstimateStatus.SENT,
      id: { not: versionId },
    },
    data: { status: WorkshopEstimateStatus.SUPERSEDED },
  });
  await invalidateSupersededApprovalTokens(
    tx,
    scope.tenantId,
    version.estimate_id,
    issuedAt,
  );

  const sent = await tx.workshopEstimateVersion.updateMany({
    where: {
      id: versionId,
      tenant_id: scope.tenantId,
      status: WorkshopEstimateStatus.DRAFT,
    },
    data: {
      ...sendFields(params, issuedAt),
      legal_entity_id: legalEntity.id,
      valid_from: validFrom,
      valid_until: validUntil,
      total_net: new Prisma.Decimal(totals.total_net),
      total_tax: new Prisma.Decimal(totals.total_tax),
      total_gross: new Prisma.Decimal(totals.total_gross),
      snapshot: snapshot,
      snapshot_sha256: hashWorkshopEstimateSnapshot(snapshot),
      legal_text_version: snapshot.legal.text_version,
      legal_text_sha256: snapshot.legal.text_sha256,
      retain_until: retainUntilAtSend(issuedAt),
    },
  });
  if (sent.count !== 1) {
    throw new ConflictException({
      code: 'ESTIMATE_NOT_DRAFT',
      message: 'Only a draft estimate version can be sent.',
    });
  }

  await storeIntakeChannel(tx, scope.tenantId, order.id, options);

  if (logo) {
    await tx.workshopEstimateBrandAssetReference.create({
      data: {
        tenant_id: scope.tenantId,
        legal_entity_id: legalEntity.id,
        workshop_estimate_version_id: versionId,
        asset_id: logo.asset_id,
      },
    });
  }

  const signatureRequest = options.signature
    ? await createSignatureRequest(tx, params, {
        legalEntityId: legalEntity.id,
        workshopOrderId: order.id,
        customer,
        issuedAt,
      })
    : null;

  if (approvalBaseUrl === null) {
    return { outboxId: null, signatureRequest };
  }
  const outboxId = await queueEstimateEmailInTx(tx, outbox, {
    tenantId: scope.tenantId,
    versionId,
    workshopOrderId: order.id,
    controllerLegalEntityId: legalEntity.id,
    vehicle: order.vehicle,
    customer,
    sellerName: legalEntity.name,
    workshopPhone: legalEntity.phone,
    estimateNumber: version.estimate.estimate_number,
    approvalBaseUrl,
    validUntil,
    issuedAt,
    revision:
      replaced?.sent_at != null
        ? {
            version: version.version,
            replacesVersion: replaced.version,
            replacesSentAt: replaced.sent_at,
            totalGross: totals.total_gross,
          }
        : null,
  });
  return { outboxId, signatureRequest };
}

/** The first answer stands (AUT-3885): the question is asked once per order. */
async function storeIntakeChannel(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  options: EstimateSendOptions,
): Promise<void> {
  if (!options.intakeChannel) return;
  await tx.workshopOrder.updateMany({
    where: { id: orderId, tenant_id: tenantId, intake_channel: null },
    data: { intake_channel: options.intakeChannel },
  });
}

function assertExpectedTotal(
  expected: string | undefined,
  actual: Prisma.Decimal.Value,
): void {
  if (expected === undefined || new Prisma.Decimal(expected).equals(actual)) {
    return;
  }
  throw new ConflictException({
    code: 'ESTIMATE_TOTAL_CHANGED',
    message: 'The estimate total changed. Check the amount and send it again.',
  });
}

/** How the frozen version left the workshop; an unsent one (AUT-4737) has neither time nor channel. */
function sendFields(params: CommitSendVersionParams, issuedAt: Date) {
  if (params.unsent) return { status: WorkshopEstimateStatus.APPROVED };
  return {
    status: WorkshopEstimateStatus.SENT,
    sent_at: issuedAt,
    sent_by_user_id: params.sentByUserId,
    sent_channel: sendChannelOf(params.options),
  };
}

function sendChannelOf(options: EstimateSendOptions): EstimateSendChannel {
  if (options.signature) return EstimateSendChannel.AUTOSIGN;
  return options.notifyCustomerByEmail
    ? EstimateSendChannel.EMAIL
    : EstimateSendChannel.IN_PERSON;
}

async function createSignatureRequest(
  tx: Prisma.TransactionClient,
  params: CommitSendVersionParams,
  sent: {
    legalEntityId: string;
    workshopOrderId: string;
    customer: Parameters<
      WorkshopEstimateSignatureService['createForSendInTx']
    >[1]['customer'];
    issuedAt: Date;
  },
): Promise<SignatureRequest> {
  const { signatures, options, scope, versionId, sentByUserId } = params;
  if (!signatures || !options.signature) {
    throw new ServiceUnavailableException({
      code: 'AUTOSIGN_NOT_CONFIGURED',
      message: 'autosign signatures are not available.',
    });
  }
  return signatures.createForSendInTx(tx, {
    scope,
    version: {
      id: versionId,
      legalEntityId: sent.legalEntityId,
      workshopOrderId: sent.workshopOrderId,
      retainUntil: retainUntilAtSend(sent.issuedAt),
      legalHold: false,
    },
    customer: sent.customer,
    input: options.signature,
    actorUserId: sentByUserId,
    now: sent.issuedAt,
  });
}
