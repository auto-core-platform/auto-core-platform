import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { AutosignConnection } from '@prisma/client';
import { RequestContextService } from '../common/services/request-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { runForEachTenant } from '../scheduler/run-for-each-tenant.js';
import { SignatureConnectionCredentials } from './signature-connection-credentials.js';
import { SignatureConnectionHealthService } from './signature-connection-health.service.js';
import { SignatureDispatchService } from './signature-dispatch.service.js';
import {
  SignatureObservationService,
  type ObservationResult,
} from './signature-observation.service.js';
import {
  SIGNATURE_PROVIDER,
  type SignatureProviderPort,
} from './signature-provider.port.js';
import { SYNC_MAX_FOLDERS_PER_CONNECTION } from './signature-status.js';
import { SignatureTelemetry } from './signature-telemetry.js';

export const AUTOSIGN_SIGNATURE_SYNC_JOB = 'autosign-signature-sync';

export type ConnectionSyncSummary = {
  backlog: number;
  processed: number;
  results: Partial<Record<ObservationResult, number>>;
};

/**
 * Cron `autosign-signature-sync` (ADR-0049 §5.2): polling plus acknowledgement. It runs under the per-job
 * advisory lock, once per tenant, over enabled, unpaused and non-retired connections. The provider calls run
 * outside any database transaction. At most 50 folders per connection per run; the rest is the backlog.
 */
@Injectable()
export class SignatureSyncService {
  private readonly logger = new Logger(SignatureSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly observations: SignatureObservationService,
    private readonly dispatch: SignatureDispatchService,
    private readonly health: SignatureConnectionHealthService,
    private readonly telemetry: SignatureTelemetry,
  ) {}

  @Cron('*/2 * * * *', { name: AUTOSIGN_SIGNATURE_SYNC_JOB })
  async sync(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      AUTOSIGN_SIGNATURE_SYNC_JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          AUTOSIGN_SIGNATURE_SYNC_JOB,
          (tenantId, now) => this.syncTenant(tenantId, now),
        ),
      this.logger,
    );
  }

  async syncTenant(tenantId: string, now: Date): Promise<void> {
    // A paused connection is probed first, so one that answers again is synced in this very run (ADR-0049 §5.5).
    await this.health.probeDue(tenantId, now);
    const connections = await this.prisma.autosignConnection.findMany({
      where: {
        tenant_id: tenantId,
        enabled: true,
        paused_at: null,
        retired_at: null,
      },
      orderBy: { created_at: 'asc' },
    });
    if (connections.length === 0) return;
    for (const connection of connections) {
      await this.syncConnection(connection, now);
    }
    await this.dispatch.requeueStale(tenantId, now);
  }

  async syncConnection(
    connection: AutosignConnection,
    now: Date,
  ): Promise<ConnectionSyncSummary | null> {
    const startedAt = Date.now();
    try {
      const summary = await this.pollConnection(connection, now);
      await this.recordOutcome(connection, now, 'OK');
      await this.health.recordSyncSuccess(connection);
      this.telemetry.metric(
        'sync_duration',
        connection.id,
        Date.now() - startedAt,
      );
      this.telemetry.metric('pending_backlog', connection.id, summary.backlog);
      this.logger.log(
        `autosign sync: pending_backlog=${summary.backlog} processed=${summary.processed} ${JSON.stringify(summary.results)}`,
      );
      return summary;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown error';
      this.logger.error(`autosign sync failed for one connection: ${name}`);
      await this.recordOutcome(connection, now, `ERROR:${name}`);
      await this.health.recordSyncFailure(connection, error, now);
      return null;
    }
  }

  private async pollConnection(
    connection: AutosignConnection,
    now: Date,
  ): Promise<ConnectionSyncSummary> {
    const credentials = this.credentials.resolve(connection);
    const pending = await this.provider.listPendingAcknowledgement(credentials);
    const batch = pending.slice(0, SYNC_MAX_FOLDERS_PER_CONNECTION);
    const results: ConnectionSyncSummary['results'] = {};
    for (const observation of batch) {
      const result = await this.observations.process({
        connection,
        credentials,
        observation,
        now,
      });
      results[result] = (results[result] ?? 0) + 1;
    }
    return {
      backlog: pending.length - batch.length,
      processed: batch.length,
      results,
    };
  }

  private async recordOutcome(
    connection: AutosignConnection,
    now: Date,
    outcome: string,
  ): Promise<void> {
    await this.prisma.autosignConnection.updateMany({
      where: { id: connection.id, tenant_id: connection.tenant_id },
      data: { last_sync_at: now, last_sync_outcome: outcome },
    });
  }
}
