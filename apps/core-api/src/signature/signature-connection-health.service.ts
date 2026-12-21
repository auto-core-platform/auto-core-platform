import { Inject, Injectable, Logger } from '@nestjs/common';
import { AuditLogAction, NotificationEventType } from '@prisma/client';
import type { AutosignConnection, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureConnectionCredentials } from './signature-connection-credentials.js';
import {
  SIGNATURE_PROVIDER,
  SignatureProviderError,
  type SignatureProviderPort,
} from './signature-provider.port.js';
import { SignatureTelemetry } from './signature-telemetry.js';

/** Why a connection is paused. Stored in `paused_reason`; stable codes, never provider text. */
export type ConnectionPauseReason = 'SYNC_FAILURES' | 'UNAUTHORIZED';

export const MAX_CONSECUTIVE_SYNC_FAILURES = 3;
export const AUTOSIGN_CONNECTION_AUDIT_ENTITY = 'AutosignConnection';
export const CONNECTION_HEALTH_AUDIT_SOURCE = 'autosign-health';

/** Minutes until the next health probe after `failedProbes` failed ones: 5, 15, 30, then hourly (ADR-0049 §5.5). */
export function probeDelayMinutes(failedProbes: number): number {
  const steps = [5, 15, 30];
  return failedProbes < steps.length ? steps[failedProbes] : 60;
}

export type ProbeOutcome = 'RESUMED' | 'STILL_DOWN' | 'NOT_PAUSED';

/** The columns a notice or audit row needs, never the key or its envelope. */
type PausedState = Pick<
  AutosignConnection,
  'paused_at' | 'paused_reason' | 'next_probe_at'
>;

const pausedSnapshot = (state: PausedState) => ({
  paused_at: state.paused_at?.toISOString() ?? null,
  paused_reason: state.paused_reason,
});

/**
 * Connection health of one autosign installation (ADR-0049 §5.5): pauses after three failed sync runs or any
 * 401/403, probes a paused connection with `GET /api/clients` on a backoff schedule and resumes it on a 200.
 * Every pause and resume is audited, announced to OWNER and ADMIN and counted; a pause also raises a Sentry alert.
 */
@Injectable()
export class SignatureConnectionHealthService {
  private readonly logger = new Logger(SignatureConnectionHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly audit: AuditService,
    private readonly push: PushNotifierService,
    private readonly telemetry: SignatureTelemetry,
  ) {}

  /** A good sync run ends a failure streak. */
  async recordSyncSuccess(connection: AutosignConnection): Promise<void> {
    if (connection.consecutive_sync_failures === 0) return;
    await this.prisma.autosignConnection.updateMany({
      where: { id: connection.id, tenant_id: connection.tenant_id },
      data: { consecutive_sync_failures: 0 },
    });
  }

  /**
   * A failed sync run. A 401/403 pauses at once; any other failure counts, and the third in a row pauses.
   * Returns true when this call paused the connection.
   */
  async recordSyncFailure(
    connection: AutosignConnection,
    error: unknown,
    now: Date,
  ): Promise<boolean> {
    if (isUnauthorized(error)) {
      return this.pause(connection, 'UNAUTHORIZED', now);
    }
    const failures = connection.consecutive_sync_failures + 1;
    if (failures >= MAX_CONSECUTIVE_SYNC_FAILURES) {
      return this.pause(connection, 'SYNC_FAILURES', now);
    }
    await this.prisma.autosignConnection.updateMany({
      where: { id: connection.id, tenant_id: connection.tenant_id },
      data: { consecutive_sync_failures: failures },
    });
    return false;
  }

  /** A provider answer of 401/403 outside the sync (dispatch, refresh) pauses the connection too. */
  async recordProviderFailure(
    connection: AutosignConnection,
    error: unknown,
    now: Date,
  ): Promise<void> {
    if (isUnauthorized(error)) {
      await this.pause(connection, 'UNAUTHORIZED', now);
    }
  }

  /** Pauses a connection once. A second caller finds it paused and does nothing. */
  async pause(
    connection: AutosignConnection,
    reason: ConnectionPauseReason,
    now: Date,
  ): Promise<boolean> {
    let notices: string[] = [];
    const paused = await this.prisma.$transaction(async (tx) => {
      const result = await tx.autosignConnection.updateMany({
        where: {
          id: connection.id,
          tenant_id: connection.tenant_id,
          paused_at: null,
        },
        data: {
          paused_at: now,
          paused_reason: reason,
          consecutive_sync_failures: 0,
          probe_attempts: 0,
          next_probe_at: addMinutes(now, probeDelayMinutes(0)),
        },
      });
      if (result.count !== 1) return false;
      await this.auditChange(
        tx,
        connection,
        { paused_at: null, paused_reason: null },
        { paused_at: now.toISOString(), paused_reason: reason },
      );
      notices = await this.notify(
        tx,
        connection,
        'AUTOSIGN_CONNECTION_PAUSED',
        now,
        { reason },
      );
      return true;
    });
    if (paused) {
      await this.push.wakeUp(connection.tenant_id, notices);
      this.logger.warn(`autosign connection paused (${reason})`);
      this.telemetry.alert('CONNECTION_PAUSED', connection.id, reason);
    }
    return paused;
  }

  /** Probes every paused connection of the tenant whose `next_probe_at` is due. */
  async probeDue(tenantId: string, now: Date): Promise<void> {
    const due = await this.prisma.autosignConnection.findMany({
      where: {
        tenant_id: tenantId,
        enabled: true,
        retired_at: null,
        paused_at: { not: null },
        OR: [{ next_probe_at: null }, { next_probe_at: { lte: now } }],
      },
      orderBy: { created_at: 'asc' },
    });
    for (const connection of due) {
      try {
        await this.probe(connection, now);
      } catch (error) {
        // One unreadable connection must not stop the sync of the tenant's others.
        this.logger.warn(
          `autosign health probe skipped one connection: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
  }

  /** `GET /api/clients` with the stored key. "Verbindung testen" and "Schlüssel ersetzen" call this at once. */
  async probe(
    connection: AutosignConnection,
    now: Date,
    actorUserId: string | null = null,
  ): Promise<ProbeOutcome> {
    if (!connection.paused_at) return 'NOT_PAUSED';
    let reachable = false;
    try {
      await this.provider.listClients(this.credentials.resolve(connection));
      reachable = true;
    } catch (error) {
      this.logger.warn(
        `autosign health probe failed (${error instanceof SignatureProviderError ? error.type : 'unknown error'})`,
      );
    }
    return reachable
      ? this.resume(connection, now, actorUserId)
      : this.recordProbeFailure(connection, now);
  }

  /** The provider answered: clear the pause, audit it and tell OWNER and ADMIN. */
  async resume(
    connection: AutosignConnection,
    now: Date,
    actorUserId: string | null = null,
  ): Promise<ProbeOutcome> {
    let notices: string[] = [];
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<ProbeOutcome> => {
        const result = await tx.autosignConnection.updateMany({
          where: {
            id: connection.id,
            tenant_id: connection.tenant_id,
            paused_at: { not: null },
          },
          data: {
            paused_at: null,
            paused_reason: null,
            next_probe_at: null,
            probe_attempts: 0,
            consecutive_sync_failures: 0,
          },
        });
        if (result.count !== 1) return 'NOT_PAUSED';
        await this.auditChange(
          tx,
          connection,
          pausedSnapshot(connection),
          { paused_at: null, paused_reason: null },
          actorUserId,
        );
        notices = await this.notify(
          tx,
          connection,
          'AUTOSIGN_CONNECTION_RESUMED',
          now,
          { reason: connection.paused_reason },
        );
        return 'RESUMED';
      },
    );
    if (outcome === 'RESUMED') {
      await this.push.wakeUp(connection.tenant_id, notices);
    }
    return outcome;
  }

  /** The provider still fails: take the next backoff step. */
  async recordProbeFailure(
    connection: AutosignConnection,
    now: Date,
  ): Promise<ProbeOutcome> {
    const failed = connection.probe_attempts + 1;
    await this.prisma.autosignConnection.updateMany({
      where: {
        id: connection.id,
        tenant_id: connection.tenant_id,
        paused_at: { not: null },
      },
      data: {
        probe_attempts: failed,
        next_probe_at: addMinutes(now, probeDelayMinutes(failed)),
      },
    });
    return 'STILL_DOWN';
  }

  private auditChange(
    tx: Prisma.TransactionClient,
    connection: Pick<AutosignConnection, 'id'>,
    before: object,
    after: object,
    actorUserId: string | null = null,
  ): Promise<void> {
    return this.audit.recordTenantMutation(
      {
        entityType: AUTOSIGN_CONNECTION_AUDIT_ENTITY,
        entityId: connection.id,
        action: AuditLogAction.UPDATE,
        actorType: actorUserId ? 'USER' : 'SYSTEM',
        actorUserId,
        source: CONNECTION_HEALTH_AUDIT_SOURCE,
        before,
        after,
      },
      tx,
    );
  }

  /** One push per OWNER and ADMIN. The key names the pause time, so one pause is one push per user. */
  private notify(
    tx: Prisma.TransactionClient,
    connection: AutosignConnection,
    eventType:
      | typeof NotificationEventType.AUTOSIGN_CONNECTION_PAUSED
      | typeof NotificationEventType.AUTOSIGN_CONNECTION_RESUMED,
    now: Date,
    payload: { reason: string | null },
  ): Promise<string[]> {
    return this.push.enqueueTenantAdminsInTx(
      tx,
      {
        tenantId: connection.tenant_id,
        eventType,
        occurrenceId: `${connection.id}:${now.toISOString()}`,
        sourceEntityType: 'AutosignConnection',
        sourceEntityId: connection.id,
        payload: { connectionId: connection.id, reason: payload.reason },
      },
      now,
    );
  }
}

function isUnauthorized(error: unknown): boolean {
  return (
    error instanceof SignatureProviderError && error.type === 'UNAUTHORIZED'
  );
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}
