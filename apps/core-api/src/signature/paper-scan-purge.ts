import type { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import type { PdfStorage } from '../common/pdf/pdf-storage.js';
import { paperChoiceKeyPrefix } from '../customer-consent/customer-consent-retention.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { stillRequired } from './evidence-retention.helpers.js';

export type PaperScanPurgeDeps = {
  prisma: PrismaService;
  storage: PdfStorage;
  audit: AuditService;
  logger: Logger;
  source: string;
};

const SELECT = {
  id: true,
  customer_id: true,
  paper_storage_bucket: true,
  paper_storage_key: true,
} satisfies Prisma.CustomerPrivacyNoticeReceiptSelect;

type Candidate = Prisma.CustomerPrivacyNoticeReceiptGetPayload<{
  select: typeof SELECT;
}>;

/** Paper receipts that still hold a scan and whose own retention has ended. */
function expiredScans(
  tenantId: string,
  now: Date,
): Prisma.CustomerPrivacyNoticeReceiptWhereInput {
  return {
    tenant_id: tenantId,
    source: 'PAPER',
    paper_purged_at: null,
    legal_hold: false,
    retain_until: { lt: now },
  };
}

/**
 * Whether the stored object is still proof for something. The same file recorded for a second version or controller
 * is one object, so every receipt that points at it counts: its own retention and the consents written from it.
 */
async function stillNeeded(
  prisma: PrismaService,
  tenantId: string,
  receipt: Candidate,
  now: Date,
): Promise<boolean> {
  const sharing = await prisma.customerPrivacyNoticeReceipt.findMany({
    where: {
      tenant_id: tenantId,
      paper_storage_key: receipt.paper_storage_key,
    },
    select: { id: true, retain_until: true, legal_hold: true },
  });
  const kept = sharing.some(
    (other) =>
      other.legal_hold ||
      other.retain_until === null ||
      other.retain_until >= now,
  );
  if (kept) return true;
  const consent = await prisma.customerConsent.findFirst({
    where: {
      tenant_id: tenantId,
      customer_id: receipt.customer_id,
      AND: [
        stillRequired(now),
        {
          OR: sharing.map((other) => ({
            idempotency_key: { startsWith: paperChoiceKeyPrefix(other.id) },
          })),
        },
      ],
    },
    select: { id: true },
  });
  return consent !== null;
}

/** The object goes first, the columns second: a crash in between leaves a row the next run finishes. */
async function purgeScan(
  deps: PaperScanPurgeDeps,
  tenantId: string,
  id: string,
  now: Date,
): Promise<boolean> {
  const where = { ...expiredScans(tenantId, now), id };
  const fresh = await deps.prisma.customerPrivacyNoticeReceipt.findFirst({
    where,
    select: SELECT,
  });
  if (!fresh?.paper_storage_key) return false;
  if (await stillNeeded(deps.prisma, tenantId, fresh, now)) return false;
  await deps.storage.deleteArchiveObject({
    bucket: fresh.paper_storage_bucket ?? resolvePdfStorageBucket(),
    key: fresh.paper_storage_key,
  });
  return deps.prisma.$transaction(async (tx) => {
    const cleared = await tx.customerPrivacyNoticeReceipt.updateMany({
      where,
      data: {
        paper_storage_bucket: null,
        paper_storage_key: null,
        paper_filename: null,
        paper_content_type: null,
        paper_purged_at: now,
      },
    });
    if (cleared.count !== 1) return false;
    await deps.audit.recordTenantMutation(
      {
        entityType: 'CustomerPrivacyNoticeReceipt',
        entityId: id,
        action: 'UPDATE',
        actorType: 'SYSTEM',
        source: deps.source,
        before: { paper_storage_key: fresh.paper_storage_key },
        after: { paper_storage_key: null },
        diff: {
          paper_storage_key: { from: fresh.paper_storage_key, to: null },
        },
      },
      tx,
    );
    return true;
  });
}

/**
 * Deletes the scans of paper signatures after the consent proof expired (AUT-2833, ADR-0049 §7.1). The receipt stays
 * with hash and recording person. Returns the number of scans removed.
 */
export async function purgeExpiredPaperScans(
  deps: PaperScanPurgeDeps,
  tenantId: string,
  now: Date,
  batchSize: number,
): Promise<number> {
  const candidates = await deps.prisma.customerPrivacyNoticeReceipt.findMany({
    where: expiredScans(tenantId, now),
    select: { id: true },
    orderBy: { retain_until: 'asc' },
    take: batchSize,
  });
  let purged = 0;
  for (const candidate of candidates) {
    try {
      if (await purgeScan(deps, tenantId, candidate.id, now)) purged += 1;
    } catch (error) {
      // The object may already be gone; the next run finds the row again and finishes it.
      deps.logger.error(
        `paper scan purge failed for one receipt: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }
  if (purged > 0) deps.logger.log(`Purged ${purged} paper signature scans`);
  return purged;
}
