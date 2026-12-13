import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  EstimateSendChannel,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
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

export type CommitSendVersionParams = {
  scope: EstimateScope;
  versionId: string;
  options: EstimateSendOptions;
  approvalBaseUrl: string | null;
  sentByUserId: string | null;
  outbox: NotificationOutboxService;
};

export async function commitSendVersionInTx(
  tx: Prisma.TransactionClient,
  params: CommitSendVersionParams,
): Promise<string | null> {
  const { scope, versionId, options, approvalBaseUrl, sentByUserId, outbox } =
    params;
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
      status: WorkshopEstimateStatus.SENT,
      legal_entity_id: legalEntity.id,
      sent_at: issuedAt,
      sent_by_user_id: sentByUserId,
      sent_channel: options.notifyCustomerByEmail
        ? EstimateSendChannel.EMAIL
        : EstimateSendChannel.IN_PERSON,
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

  if (approvalBaseUrl === null) {
    return null;
  }
  return queueEstimateEmailInTx(tx, outbox, {
    tenantId: scope.tenantId,
    versionId,
    workshopOrderId: order.id,
    controllerLegalEntityId: legalEntity.id,
    vehicle: order.vehicle,
    customer,
    sellerName: legalEntity.name,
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
}
