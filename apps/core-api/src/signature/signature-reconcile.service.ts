import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import { RequestContextService } from '../common/services/request-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { runForEachTenant } from '../scheduler/run-for-each-tenant.js';
import { SignatureConnectionCredentials } from './signature-connection-credentials.js';
import { SignatureConnectionHealthService } from './signature-connection-health.service.js';
import { SignatureFolderRefreshService } from './signature-folder-refresh.service.js';
import { SignatureProviderError } from './signature-provider.port.js';

export const AUTOSIGN_SIGNATURE_RECONCILE_JOB = 'autosign-signature-reconcile';
/** A request that was not observed for this long is read again (ADR-0049 §5.4). */
export const RECONCILE_STALE_AFTER_MS = 30 * 60 * 1000;
/** At most this many folders per connection and run; the next hourly run takes the rest. */
export const RECONCILE_MAX_REQUESTS_PER_CONNECTION = 200;

export type ReconcileSummary = {
  checked: number;
  notFound: number;
  cancelled: number;
  failed: number;
};

/**
 * Cron `autosign-signature-reconcile` (ADR-0049 §5.4), hourly under the per-job advisory lock: reads the folder of every
 * `PREPARING`, `SENT` or `PARTIALLY_SIGNED` request that was not observed for 30 minutes and processes it like a poll
 * entry. It catches folders the pending list missed and retries downloads that failed (the request stays open until
 * its evidence is stored), and it checks the pinned version (integrity alert). The subject handler's `afterRefresh`
 * hook may then cancel a request that is still open.
 */
@Injectable()
export class SignatureReconcileService {
  private readonly logger = new Logger(SignatureReconcileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly refresher: SignatureFolderRefreshService,
    private readonly health: SignatureConnectionHealthService,
  ) {}

  @Cron('7 * * * *', { name: AUTOSIGN_SIGNATURE_RECONCILE_JOB })
  async reconcile(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      AUTOSIGN_SIGNATURE_RECONCILE_JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          AUTOSIGN_SIGNATURE_RECONCILE_JOB,
          (tenantId, now) => this.reconcileTenant(tenantId, now),
        ),
      this.logger,
    );
  }

  async reconcileTenant(tenantId: string, now: Date): Promise<void> {
    const connections = await this.prisma.autosignConnection.findMany({
      where: {
        tenant_id: tenantId,
        enabled: true,
        paused_at: null,
        retired_at: null,
      },
      orderBy: { created_at: 'asc' },
    });
    for (const connection of connections) {
      try {
        const summary = await this.reconcileConnection(connection, now);
        this.logger.log(
          `autosign reconcile: checked=${summary.checked} notFound=${summary.notFound} cancelled=${summary.cancelled} failed=${summary.failed}`,
        );
      } catch (error) {
        this.logger.error(
          `autosign reconcile failed for one connection: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
  }

  async reconcileConnection(
    connection: AutosignConnection,
    now: Date,
  ): Promise<ReconcileSummary> {
    const requests = await this.staleRequests(connection, now);
    const summary: ReconcileSummary = {
      checked: 0,
      notFound: 0,
      cancelled: 0,
      failed: 0,
    };
    if (requests.length === 0) return summary;
    const credentials = this.credentials.resolve(connection);
    for (const request of requests) {
      const stop = await this.refreshOne(
        connection,
        credentials,
        request,
        now,
        summary,
      );
      if (stop) break;
    }
    return summary;
  }

  /** Refreshes one request into `summary`; true when the rest of this connection should be skipped. */
  private async refreshOne(
    connection: AutosignConnection,
    credentials: ReturnType<SignatureConnectionCredentials['resolve']>,
    request: SignatureRequest,
    now: Date,
    summary: ReconcileSummary,
  ): Promise<boolean> {
    try {
      const result = await this.refresher.refresh({
        connection,
        credentials,
        request,
        now,
      });
      summary.checked += 1;
      if (result.observation === 'NOT_FOUND') summary.notFound += 1;
      if (result.cancelled) summary.cancelled += 1;
      return false;
    } catch (error) {
      summary.failed += 1;
      if (error instanceof SignatureProviderError) {
        await this.health.recordProviderFailure(connection, error, now);
        // The key is refused: every further call of this connection would fail the same way.
        if (error.type === 'UNAUTHORIZED') return true;
      }
      this.logger.warn(
        `autosign reconcile skipped one folder: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return false;
    }
  }

  private staleRequests(connection: AutosignConnection, now: Date) {
    const staleBefore = new Date(now.getTime() - RECONCILE_STALE_AFTER_MS);
    return this.prisma.signatureRequest.findMany({
      where: {
        tenant_id: connection.tenant_id,
        connection_id: connection.id,
        status: { in: ['PREPARING', 'SENT', 'PARTIALLY_SIGNED'] },
        OR: [
          { last_observed_at: null },
          { last_observed_at: { lt: staleBefore } },
        ],
      },
      orderBy: { created_at: 'asc' },
      take: RECONCILE_MAX_REQUESTS_PER_CONNECTION,
    });
  }
}
