import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { runForEachTenant } from '../scheduler/run-for-each-tenant.js';
import { stillRequired } from './evidence-retention.helpers.js';
import { purgeExpiredPaperScans } from './paper-scan-purge.js';

export const AUTOSIGN_EVIDENCE_PURGE_JOB = 'autosign-evidence-purge';
/** At most this many requests per tenant and run; the next daily run takes the rest. */
export const EVIDENCE_PURGE_BATCH_SIZE = 100;

const ELIGIBLE_SELECT = {
  id: true,
  signed_pdf_bucket: true,
  signed_pdf_key: true,
  signed_pdf_generation: true,
  evidence_key: true,
} satisfies Prisma.SignatureRequestSelect;

/**
 * Retention of signature evidence (ADR-0049 §7.1), after the existing retention-purge pattern: a daily cron under the
 * per-job advisory lock, once per tenant. It deletes the stored `signed.pdf` and `evidence.json` and clears the
 * evidence and signee columns of the request. It never downloads or renders anything again.
 *
 * - KVA evidence follows its estimate version: it goes when the version's `retain_until` has passed (the version is
 *   extended at `INVOICED`, so this always reads the current date) and the version is not on `legal_hold`.
 * - Privacy evidence follows the consent proof chain: it goes when its receipt and every consent that references the
 *   request have expired and none is on `legal_hold`. A receipt is therefore kept at least as long as the newest
 *   consent that references it.
 * - The scan of a paper signature (AUT-2833) has no request; `purgeExpiredPaperScans` applies the same proof-chain
 *   rule to its receipt.
 * - A `legal_hold` on the request itself always wins. A request's own `retain_until`, when set, must have passed too.
 *
 * Ledger rows (consents, receipts, approvals) are never deleted here: they leave only through the consent spec's own
 * lifecycle. The request row, its history and its status stay; only the evidence objects and the signee columns go.
 */
@Injectable()
export class SignatureEvidenceRetentionService {
  private readonly logger = new Logger(SignatureEvidenceRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly storage: PdfStorage,
    private readonly audit: AuditService,
  ) {}

  @Cron('41 3 * * *', { name: AUTOSIGN_EVIDENCE_PURGE_JOB })
  async purgeExpiredEvidence(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      AUTOSIGN_EVIDENCE_PURGE_JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          AUTOSIGN_EVIDENCE_PURGE_JOB,
          async (tenantId, now) => {
            await this.purgeForTenant(tenantId, now);
          },
        ),
      this.logger,
    );
  }

  /** Returns the number of requests and paper receipts whose evidence was removed. */
  async purgeForTenant(tenantId: string, now: Date): Promise<number> {
    const scans = await purgeExpiredPaperScans(
      {
        prisma: this.prisma,
        storage: this.storage,
        audit: this.audit,
        logger: this.logger,
        source: AUTOSIGN_EVIDENCE_PURGE_JOB,
      },
      tenantId,
      now,
      EVIDENCE_PURGE_BATCH_SIZE,
    );
    const candidates = await this.prisma.signatureRequest.findMany({
      where: this.eligible(tenantId, now),
      select: ELIGIBLE_SELECT,
      orderBy: { created_at: 'asc' },
      take: EVIDENCE_PURGE_BATCH_SIZE,
    });
    let purged = 0;
    for (const candidate of candidates) {
      try {
        if (await this.purgeOne(tenantId, candidate.id, now)) purged += 1;
      } catch (error) {
        // The objects may already be gone; the next run finds the row again and finishes it.
        this.logger.error(
          `autosign evidence purge failed for one request: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
    if (purged > 0) {
      this.logger.log(`Purged signature evidence of ${purged} requests`);
    }
    return purged + scans;
  }

  /**
   * Re-reads the request with the eligibility condition right before it deletes anything, so a `legal_hold` or a
   * newer consent set since the listing wins. Objects go first, the columns second: a crash in between leaves a row
   * that the next run finishes, never an object nobody points to.
   */
  private async purgeOne(
    tenantId: string,
    id: string,
    now: Date,
  ): Promise<boolean> {
    const fresh = await this.prisma.signatureRequest.findFirst({
      where: { ...this.eligible(tenantId, now), id },
      select: ELIGIBLE_SELECT,
    });
    if (!fresh) return false;
    const bucket = fresh.signed_pdf_bucket ?? resolvePdfStorageBucket();
    if (fresh.signed_pdf_key) {
      await this.storage.deleteArchiveObject({
        bucket,
        key: fresh.signed_pdf_key,
        generation: fresh.signed_pdf_generation,
      });
    }
    if (fresh.evidence_key) {
      await this.storage.deleteArchiveObject({
        bucket,
        key: fresh.evidence_key,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const cleared = await tx.signatureRequest.updateMany({
        where: { ...this.eligible(tenantId, now), id },
        data: {
          signed_pdf_bucket: null,
          signed_pdf_key: null,
          signed_pdf_generation: null,
          signed_pdf_sha256: null,
          evidence_key: null,
          evidence_sha256: null,
          signee_name: null,
          signee_email: null,
          signing_location: null,
          signing_client_id: null,
          signing_client_name: null,
          signing_client_time_zone: null,
        },
      });
      if (cleared.count !== 1) return false;
      await this.audit.recordTenantMutation(
        {
          entityType: 'SignatureRequest',
          entityId: id,
          action: 'UPDATE',
          actorType: 'SYSTEM',
          source: AUTOSIGN_EVIDENCE_PURGE_JOB,
          before: {
            signed_pdf_key: fresh.signed_pdf_key,
            evidence_key: fresh.evidence_key,
          },
          after: { signed_pdf_key: null, evidence_key: null },
          diff: {
            signed_pdf_key: { from: fresh.signed_pdf_key, to: null },
            evidence_key: { from: fresh.evidence_key, to: null },
          },
        },
        tx,
      );
      return true;
    });
  }

  /** Requests that still hold evidence and whose retention has ended on every side. */
  private eligible(
    tenantId: string,
    now: Date,
  ): Prisma.SignatureRequestWhereInput {
    const ownRetentionOver: Prisma.SignatureRequestWhereInput = {
      OR: [{ retain_until: null }, { retain_until: { lt: now } }],
    };
    const expired = { retain_until: { lt: now }, legal_hold: false } as const;
    return {
      tenant_id: tenantId,
      legal_hold: false,
      AND: [
        ownRetentionOver,
        {
          OR: [
            { signed_pdf_key: { not: null } },
            { evidence_key: { not: null } },
          ],
        },
        {
          OR: [
            {
              kind: 'WORKSHOP_ESTIMATE',
              workshop_estimate_version: { is: expired },
            },
            {
              kind: 'CUSTOMER_PRIVACY_DECLARATION',
              privacy_notice_receipts: { some: expired },
              NOT: [
                { privacy_notice_receipts: { some: stillRequired(now) } },
                { customer_consents: { some: stillRequired(now) } },
              ],
            },
          ],
        },
      ],
    };
  }
}
