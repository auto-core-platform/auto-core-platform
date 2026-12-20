import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SignatureEvidenceError,
  SignatureEvidenceService,
  type StoredSignatureEvidence,
} from './signature-evidence.service.js';
import {
  planObservation,
  type ObservationAction,
  type ObservationPlan,
} from './signature-observation-plan.js';
import {
  SIGNATURE_PROVIDER,
  SignatureProviderError,
  type AcknowledgementOutcome,
  type SignatureFolderObservation,
  type SignatureProviderConnection,
  type SignatureProviderPort,
  type SignatureSigningDetail,
} from './signature-provider.port.js';
import {
  EXTERNAL_STATUS_CODE,
  observationKey,
  trustedSignedAt,
} from './signature-status.js';
import {
  SignatureSubjectHandlerRegistry,
  type SignatureEvidence,
} from './signature-subject-handler.js';
import { SignatureTelemetry } from './signature-telemetry.js';
import {
  SignatureConcurrentChangeError,
  SignatureTransitionService,
} from './signature-transition.service.js';

export type ObservationResult =
  /** Folder of another connection of this tenant: skipped without acknowledgement. */
  | 'OTHER_CONNECTION'
  | 'IGNORED'
  | 'PENDING'
  | 'ALREADY_APPLIED'
  | 'APPLIED'
  /** A concurrent writer changed the request: nothing acknowledged, the next run decides. */
  | 'CONFLICT'
  /** Evidence or commit failed: acknowledged `RecoverableError`, the folder stays pending. */
  | 'RETRY';

const ACK_OUTCOMES: readonly AcknowledgementOutcome[] = [
  'SUCCESS',
  'RECOVERABLE_ERROR',
  'ERROR',
  'IGNORED',
];

/**
 * One folder observation, applied exactly once (ADR-0049 §5.2). Shared by the sync cron and a manual refresh, so
 * both hit the same observation key: the key is read first, then written in the same transaction as the transition.
 * The provider calls (download, acknowledge) run outside every transaction.
 */
@Injectable()
export class SignatureObservationService {
  private readonly logger = new Logger(SignatureObservationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    private readonly handlers: SignatureSubjectHandlerRegistry,
    private readonly transitions: SignatureTransitionService,
    private readonly evidence: SignatureEvidenceService,
    private readonly telemetry: SignatureTelemetry,
  ) {}

  async process(input: ObservationInput): Promise<ObservationResult> {
    const { connection, credentials, observation, now } = input;
    const folderId = observation.folderId.toLowerCase();
    const request = await this.prisma.signatureRequest.findFirst({
      where: {
        tenant_id: connection.tenant_id,
        connection_id: connection.id,
        external_folder_id: folderId,
      },
    });
    if (!request) return this.unknownFolder(input, folderId);
    if (observation.status === 'PENDING') {
      await this.recordPending(request, observation, now);
      return 'PENDING';
    }
    const key = observationKey(observation);
    const applied = await this.findApplied(request, key);
    if (applied) {
      await this.acknowledge(
        request,
        credentials,
        ackOf(applied),
        undefined,
        now,
      );
      return 'ALREADY_APPLIED';
    }
    const plan = planObservation(request, observation);
    if (request.status === 'PREPARING' && !plan.versionId) return 'RETRY';
    return this.applyObservation({ ...input, request, key, plan });
  }

  /** Evidence first (outside every transaction), then one transaction, then the acknowledgement. */
  private async applyObservation(
    ctx: ObservationContext,
  ): Promise<ObservationResult> {
    const { request, credentials, observation, plan, now } = ctx;
    const times = trustedSignedAt({
      channel: request.channel,
      rawClientTime: observation.signingDetails.find((d) => d.clientTime)
        ?.clientTime,
      sentAt: request.sent_at ?? now,
      observedAt: now,
    });
    let stored: StoredSignatureEvidence | null = null;
    try {
      stored = await this.storeEvidence(ctx, times.clamped);
    } catch (error) {
      return this.retry(request, credentials, error, now);
    }
    let effective: ObservationAction;
    try {
      effective = await this.prisma.$transaction((tx) =>
        this.apply(tx, { ...ctx, stored, times }),
      );
    } catch (error) {
      if (isUniqueConflict(error)) {
        // Another writer applied this observation first: only acknowledge.
        await this.acknowledge(
          request,
          credentials,
          plan.ack,
          plan.ackMessage,
          now,
        );
        return 'ALREADY_APPLIED';
      }
      if (error instanceof SignatureConcurrentChangeError) return 'CONFLICT';
      return this.retry(request, credentials, error, now);
    }
    this.count(request, effective);
    await this.acknowledge(
      request,
      credentials,
      plan.ack,
      plan.ackMessage,
      now,
    );
    return 'APPLIED';
  }

  /** Metrics and the integrity alert, after the commit. Connection id and counts only, no PII. */
  private count(request: SignatureRequest, action: ObservationAction): void {
    const connectionId = request.connection_id;
    if (action === 'SIGN') {
      this.telemetry.metric('signed_applied', connectionId, 1);
    } else if (action === 'LATE') {
      this.telemetry.metric('late_signatures', connectionId, 1);
    } else if (action === 'INTEGRITY') {
      this.telemetry.metric('integrity_alerts', connectionId, 1);
      this.telemetry.alert('INTEGRITY_ALERT', connectionId);
    }
  }

  private storeEvidence(
    ctx: ObservationContext,
    clamped: boolean,
  ): Promise<StoredSignatureEvidence | null> {
    if (ctx.plan.action !== 'SIGN' && ctx.plan.action !== 'LATE') {
      return Promise.resolve(null);
    }
    return this.evidence.store({
      request: ctx.request,
      connection: ctx.connection,
      credentials: ctx.credentials,
      observation: ctx.observation,
      observedAt: ctx.now,
      versionId: ctx.plan.versionId as string,
      clamped,
    });
  }

  private async findApplied(
    request: SignatureRequest,
    key: string,
  ): Promise<Prisma.JsonValue | null> {
    const event = await this.prisma.signatureRequestEvent.findFirst({
      where: {
        tenant_id: request.tenant_id,
        signature_request_id: request.id,
        type: 'APPLIED',
        observation_key: key,
      },
      select: { details: true },
    });
    return event ? event.details : null;
  }

  private async unknownFolder(
    input: {
      connection: AutosignConnection;
      credentials: SignatureProviderConnection;
      observation: SignatureFolderObservation;
    },
    folderId: string,
  ): Promise<ObservationResult> {
    const { connection, observation } = input;
    const other = await this.prisma.signatureRequest.findFirst({
      where: {
        tenant_id: connection.tenant_id,
        external_folder_id: folderId,
        connection_id: { not: connection.id },
      },
      select: { id: true },
    });
    if (other) return 'OTHER_CONNECTION';
    // autosign refuses to acknowledge a folder nobody signed (3004): a pending foreign folder is left alone.
    if (observation.status === 'PENDING') return 'PENDING';
    await this.ackProvider(input.credentials, folderId, 'IGNORED');
    return 'IGNORED';
  }

  private async recordPending(
    request: SignatureRequest,
    observation: SignatureFolderObservation,
    now: Date,
  ): Promise<void> {
    const versionId = observation.version?.id ?? observation.versions[0]?.id;
    try {
      await this.prisma.$transaction(async (tx) => {
        if (request.status === 'PREPARING' && versionId) {
          await this.transitions.markSent(tx, request, {
            versionId,
            at: now,
            adopted: true,
          });
        }
        await tx.signatureRequest.updateMany({
          where: { id: request.id, tenant_id: request.tenant_id },
          data: { last_observed_at: now },
        });
      });
    } catch (error) {
      if (!(error instanceof SignatureConcurrentChangeError)) throw error;
    }
  }

  /** Returns the action that took effect: a signature the handler did not apply counts as a late one. */
  private async apply(
    tx: Prisma.TransactionClient,
    ctx: AppliedContext,
  ): Promise<ObservationAction> {
    const { request, observation, key, plan, now } = ctx;
    // First write: a concurrent applier of the same observation fails here on the unique key and rolls back.
    await this.transitions.recordEvent(tx, request, {
      type: 'APPLIED',
      observationKey: key,
      externalStatus: EXTERNAL_STATUS_CODE[observation.status],
      externalVersionId: observation.version?.id ?? null,
      at: now,
      details: { result: plan.action, ack: plan.ack },
    });
    const current =
      request.status === 'PREPARING'
        ? await this.transitions.markSent(tx, request, {
            versionId: plan.versionId as string,
            at: now,
            adopted: true,
          })
        : request;
    const effective = await this.actions[plan.action](tx, current, ctx);
    await tx.signatureRequest.updateMany({
      where: { id: request.id, tenant_id: request.tenant_id },
      data: { last_observed_at: now },
    });
    return effective ?? plan.action;
  }

  private readonly actions: Record<
    ObservationAction,
    (
      tx: Prisma.TransactionClient,
      current: SignatureRequest,
      ctx: AppliedContext,
    ) => Promise<ObservationAction | void>
  > = {
    SIGN: (tx, current, ctx) => this.applySigned(tx, current, ctx),
    PARTIAL: async (tx, current, ctx) => {
      await this.transitions.transition(tx, current, {
        ...statusChange(ctx, 'PARTIALLY_SIGNED'),
        details: { unexpected: true },
      });
    },
    EXPIRE: async (tx, current, ctx) => {
      await this.transitions.transition(tx, current, {
        ...statusChange(ctx, 'EXPIRED'),
        data: { ...observedColumns(ctx), expired_at: ctx.now },
      });
    },
    LATE: async (tx, current, ctx) => {
      await this.transitions.annotate(tx, current, {
        type: 'LATE_SIGNATURE',
        at: ctx.now,
        externalStatus: EXTERNAL_STATUS_CODE[ctx.observation.status],
        details: evidenceDetails(ctx.stored),
        data: {
          ...observedColumns(ctx),
          late_signature_at: current.late_signature_at ?? ctx.now,
          signed_observed_at: ctx.now,
          ...evidenceColumns(ctx.stored),
        },
      });
    },
    INTEGRITY: async (tx, current, ctx) => {
      await this.transitions.annotate(tx, current, {
        type: 'INTEGRITY_ALERT',
        at: ctx.now,
        externalStatus: EXTERNAL_STATUS_CODE[ctx.observation.status],
        externalVersionId: ctx.observation.version?.id ?? null,
        details: { pinnedVersionId: current.external_version_id },
        data: {
          ...observedColumns(ctx),
          integrity_alert_at: current.integrity_alert_at ?? ctx.now,
        },
      });
    },
    NOOP: () => Promise.resolve(),
  };

  private async applySigned(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    ctx: AppliedContext,
  ): Promise<ObservationAction> {
    const { observation, stored, times, now } = ctx;
    if (!stored) throw new SignatureEvidenceError('EVIDENCE_INVALID');
    const handler = this.handlers.find(request.kind);
    if (!handler) throw new Error('No signature handler for this request kind');
    const signee = signeeOf(observation);
    // The handler runs while the request is still open: it may refuse to apply (late, or decided elsewhere).
    const result = (await handler.applySigned(tx, request, {
      signedAt: times.signedAt,
      signedObservedAt: now,
      signingClientTime: times.clientTime,
      signeeName: signee.name,
      signeeEmail: signee.email,
      signedPdf: stored.signedPdf,
      evidence: stored.evidence,
      formFields: observation.formFields,
    } satisfies SignatureEvidence)) ?? { outcome: 'APPLIED' as const };
    const signedColumns = {
      ...observedColumns(ctx),
      signed_at: times.signedAt,
      signed_observed_at: now,
      signing_client_time: times.clientTime,
      ...signee.columns,
      ...evidenceColumns(stored),
    };
    const late = result.outcome !== 'APPLIED';
    const signed = await this.transitions.transition(
      tx,
      request,
      result.outcome === 'CANCEL'
        ? {
            ...statusChange(ctx, 'CANCELLED'),
            type: 'CANCELLED',
            details: { reason: result.reason, signed: true },
            data: {
              ...signedColumns,
              cancel_reason: result.reason,
              cancelled_at: now,
              late_signature_at: now,
            },
          }
        : {
            ...statusChange(ctx, 'SIGNED'),
            details: { clientTimeClamped: times.clamped },
            data: {
              ...signedColumns,
              ...(late ? { late_signature_at: now } : {}),
            },
          },
    );
    await this.transitions.recordEvent(tx, signed, {
      type: 'EVIDENCE_STORED',
      at: now,
      details: evidenceDetails(stored),
    });
    if (late) {
      await this.transitions.recordEvent(tx, signed, {
        type: 'LATE_SIGNATURE',
        at: now,
        details: {
          result: result.outcome,
          ...(result.outcome === 'CANCEL' ? { reason: result.reason } : {}),
        },
      });
    }
    return late ? 'LATE' : 'SIGN';
  }

  /** A failed download or commit: acknowledge `RecoverableError` so the folder stays pending (never `Success`). */
  private async retry(
    request: SignatureRequest,
    credentials: SignatureProviderConnection,
    error: unknown,
    now: Date,
  ): Promise<ObservationResult> {
    const code =
      error instanceof SignatureEvidenceError ? error.code : 'ACP_APPLY_FAILED';
    this.logger.warn(
      `Signature observation not applied (${code}): ${error instanceof Error ? error.name : 'unknown error'}`,
    );
    await this.acknowledge(
      request,
      credentials,
      'RECOVERABLE_ERROR',
      code,
      now,
    );
    return 'RETRY';
  }

  private async acknowledge(
    request: SignatureRequest,
    credentials: SignatureProviderConnection,
    outcome: AcknowledgementOutcome,
    message: string | undefined,
    now: Date,
  ): Promise<void> {
    const sent = await this.ackProvider(
      credentials,
      request.external_folder_id,
      outcome,
      message,
    );
    if (!sent) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.signatureRequest.updateMany({
        where: { id: request.id, tenant_id: request.tenant_id },
        data: { last_ack_status: outcome, last_acked_at: now },
      });
      await this.transitions.recordEvent(tx, request, {
        type: 'ACKNOWLEDGED',
        at: now,
        details: { outcome },
      });
    });
  }

  /** Never throws: a failed acknowledgement leaves the folder pending, so the next poll acknowledges again. */
  private async ackProvider(
    credentials: SignatureProviderConnection,
    folderId: string,
    outcome: AcknowledgementOutcome,
    message?: string,
  ): Promise<boolean> {
    try {
      await this.provider.acknowledge(credentials, folderId, outcome, message);
      return true;
    } catch (error) {
      if (!(error instanceof SignatureProviderError)) throw error;
      this.logger.warn(
        `Signature acknowledgement failed (${error.type}${error.providerCode ? ` ${error.providerCode}` : ''})`,
      );
      return false;
    }
  }
}

type ObservationInput = {
  connection: AutosignConnection;
  credentials: SignatureProviderConnection;
  observation: SignatureFolderObservation;
  now: Date;
};

type ObservationContext = ObservationInput & {
  request: SignatureRequest;
  key: string;
  plan: ObservationPlan;
};

type AppliedContext = ObservationContext & {
  stored: StoredSignatureEvidence | null;
  times: ReturnType<typeof trustedSignedAt>;
};

/** Columns every applied observation refreshes. */
function observedColumns(ctx: AppliedContext) {
  return {
    external_status: EXTERNAL_STATUS_CODE[ctx.observation.status],
    last_observed_at: ctx.now,
  };
}

function statusChange(
  ctx: AppliedContext,
  to: 'PARTIALLY_SIGNED' | 'EXPIRED' | 'SIGNED' | 'CANCELLED',
) {
  return {
    to,
    type: 'OBSERVED' as const,
    at: ctx.now,
    externalStatus: EXTERNAL_STATUS_CODE[ctx.observation.status],
    data: observedColumns(ctx),
  };
}

const orNull = <T>(value: T | null | undefined): T | null => value ?? null;

/** The signee as autosign reports it: kept in columns, never in events. */
function signeeOf(observation: SignatureFolderObservation) {
  const detail: Partial<SignatureSigningDetail> =
    observation.signingDetails[0] ?? {};
  const name = orNull(detail.signee);
  const email = orNull(detail.email);
  return {
    name,
    email,
    columns: {
      signee_name: name,
      signee_email: email,
      signing_location: orNull(detail.signingLocation),
      signing_client_id: orNull(detail.clientId),
      signing_client_time_zone: orNull(detail.clientTimeZoneId),
    },
  };
}

function evidenceColumns(stored: StoredSignatureEvidence | null) {
  if (!stored) return {};
  return {
    signed_pdf_bucket: stored.signedPdf.bucket,
    signed_pdf_key: stored.signedPdf.key,
    signed_pdf_generation: stored.signedPdf.generation,
    signed_pdf_sha256: stored.signedPdf.sha256,
    evidence_key: stored.evidence.key,
    evidence_sha256: stored.evidence.sha256,
  };
}

function evidenceDetails(
  stored: StoredSignatureEvidence | null,
): Prisma.InputJsonObject {
  return stored
    ? {
        signedPdfSha256: stored.signedPdf.sha256,
        evidenceSha256: stored.evidence.sha256,
      }
    : {};
}

function ackOf(details: Prisma.JsonValue): AcknowledgementOutcome {
  const ack =
    typeof details === 'object' && details !== null && !Array.isArray(details)
      ? details.ack
      : undefined;
  return ACK_OUTCOMES.find((outcome) => outcome === ack) ?? 'SUCCESS';
}

function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
