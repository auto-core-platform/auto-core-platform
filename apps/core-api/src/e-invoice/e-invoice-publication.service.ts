import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as Sentry from '@sentry/node';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { runForEachTenant } from '../scheduler/run-for-each-tenant.js';
import {
  assertEInvoiceArchiveVerified,
  EInvoicePublicationFault,
  publishEInvoiceArtifact,
  requiredEInvoiceKinds,
} from './e-invoice-artifact.js';
import { EInvoiceDeliveryService } from './e-invoice-delivery.service.js';
import { EInvoiceHybridRequest } from './e-invoice-hybrid.request.js';

const JOB = 'e-invoice-publication';
const OPERATION = 'PUBLISH';
const BATCH = 20;
const LEASE_MS = 5 * 60_000;
const MAX_BACKOFF_MINUTES = 60;
const HYBRID_RECHECK_MS = 15 * 60_000;
/** Rule ID on the outbox row while the packaging step has not staged the hybrid. Not an API error. */
const AWAITING_HYBRID = 'HYBRID_PENDING';

type Claim = {
  id: string;
  tenant_id: string;
  document_id: string;
  attempt: number;
};

function toFault(error: unknown): EInvoicePublicationFault {
  // Anything unexpected keeps the staging copy and is tried again; the message stays out.
  return error instanceof EInvoicePublicationFault
    ? error
    : new EInvoicePublicationFault(false, 'STORAGE_UNAVAILABLE');
}

/**
 * Publishes staged e-invoice bytes into the immutable archive (AUT-4299, ADR-0054 §7). The
 * publication outbox row carries the state: PENDING (staged), VERIFYING (claimed), RETRYABLE,
 * QUARANTINED or READY. Only READY may be delivered, and only READY loses its staging copy.
 * Financial status never depends on any of it.
 */
@Injectable()
export class EInvoicePublicationService {
  private readonly logger = new Logger(EInvoicePublicationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly storage: PdfStorage,
    private readonly hybrids: EInvoiceHybridRequest,
    private readonly deliveries: EInvoiceDeliveryService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: JOB })
  async publishPending(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          JOB,
          (tenantId, now) => this.publishTenant(tenantId, now),
        ),
      this.logger,
    );
  }

  /** One tenant's pass under a worker context: publish, clean up, then deliver what is due. */
  async publishTenant(tenantId: string, now = new Date()): Promise<void> {
    const due = await this.prisma.eInvoiceDispatch.findMany({
      where: {
        tenant_id: tenantId,
        operation: OPERATION,
        OR: [
          {
            state: { in: ['PENDING', 'RETRYABLE'] },
            OR: [{ retry_at: null }, { retry_at: { lte: now } }],
          },
          { state: 'VERIFYING', lease_until: { lt: now } },
        ],
      },
      // New rows first, then the longest waiting: documents that keep coming back (no hybrid yet,
      // or a lasting fault) must not fill every batch ahead of newer publications.
      orderBy: [
        { retry_at: { sort: 'asc', nulls: 'first' } },
        { createdAt: 'asc' },
      ],
      take: BATCH,
    });
    for (const row of due) {
      const claimed = await this.prisma.eInvoiceDispatch.updateMany({
        where: {
          id: row.id,
          tenant_id: tenantId,
          state: row.state,
          attempt: row.attempt,
        },
        data: {
          state: 'VERIFYING',
          attempt: row.attempt + 1,
          lease_until: new Date(now.getTime() + LEASE_MS),
        },
      });
      if (claimed.count !== 1) continue;
      await this.publish({ ...row, attempt: row.attempt + 1 }, now);
    }
    await this.removeVerifiedStaging(tenantId);
    await this.deliveries.deliverTenant(tenantId, now);
  }

  private async publish(claim: Claim, now: Date): Promise<void> {
    try {
      const document = await this.prisma.eInvoiceDocument.findFirstOrThrow({
        where: { id: claim.document_id, tenant_id: claim.tenant_id },
        include: { stages: true, validations: true, artifacts: true },
      });
      for (const kind of requiredEInvoiceKinds(document.profile_code)) {
        const artifact = await publishEInvoiceArtifact(
          this.storage,
          document,
          kind,
        );
        if (artifact === 'waiting') {
          await this.finish(claim, {
            state: 'PENDING',
            retry_at: new Date(now.getTime() + HYBRID_RECHECK_MS),
            error_code: AWAITING_HYBRID,
          });
          await this.hybrids.request(claim.tenant_id, claim.document_id);
          return;
        }
        if (artifact) {
          await this.prisma.eInvoiceArtifact.create({ data: artifact });
        }
      }
      await this.finish(claim, {
        state: 'READY',
        retry_at: null,
        error_code: null,
      });
    } catch (error) {
      const fault = toFault(error);
      const backoffMinutes = Math.min(2 ** claim.attempt, MAX_BACKOFF_MINUTES);
      await this.finish(claim, {
        state: fault.quarantine ? 'QUARANTINED' : 'RETRYABLE',
        retry_at: fault.quarantine
          ? null
          : new Date(now.getTime() + backoffMinutes * 60_000),
        error_code: fault.code,
      });
      this.report(claim.document_id, fault);
    }
  }

  /** Compare and set: a run whose lease was taken over changes nothing. */
  private async finish(
    claim: Claim,
    data: {
      state: 'PENDING' | 'READY' | 'RETRYABLE' | 'QUARANTINED';
      retry_at: Date | null;
      error_code: string | null;
    },
  ): Promise<void> {
    await this.prisma.eInvoiceDispatch.updateMany({
      where: {
        id: claim.id,
        tenant_id: claim.tenant_id,
        state: 'VERIFYING',
        attempt: claim.attempt,
      },
      data: { ...data, lease_until: null },
    });
  }

  /** Idempotent: removes only staging copies, and only after the archive was read back. */
  private async removeVerifiedStaging(tenantId: string): Promise<void> {
    const published = await this.prisma.eInvoiceDocument.findMany({
      where: {
        tenant_id: tenantId,
        stages: { some: {} },
        dispatches: { some: { operation: OPERATION, state: 'READY' } },
      },
      include: { stages: true, artifacts: true },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    for (const document of published) {
      try {
        await assertEInvoiceArchiveVerified(this.storage, document);
        await this.prisma.eInvoiceStage.deleteMany({
          where: {
            tenant_id: tenantId,
            document_id: document.id,
            id: { in: document.stages.map((stage) => stage.id) },
          },
        });
      } catch (error) {
        const fault = toFault(error);
        if (fault.quarantine) {
          await this.prisma.eInvoiceDispatch.updateMany({
            where: {
              tenant_id: tenantId,
              document_id: document.id,
              operation: OPERATION,
              state: 'READY',
            },
            data: { state: 'QUARANTINED', error_code: fault.code },
          });
        }
        this.report(document.id, fault);
      }
    }
  }

  /** Correlation ID, status and rule ID only: no bytes, keys or storage messages. */
  private report(documentId: string, fault: EInvoicePublicationFault): void {
    const status = fault.quarantine ? 'quarantined' : 'retryable';
    const message = `E-invoice publication ${status}: document ${documentId}, rule ${fault.code}.`;
    if (!fault.quarantine) {
      this.logger.warn(message);
      return;
    }
    this.logger.error(message);
    Sentry.captureMessage(message, 'error');
  }
}
