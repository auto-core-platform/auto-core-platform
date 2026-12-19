import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AutosignConnection,
  Prisma,
  SignatureRequest,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import {
  encryptSecretEnvelope,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SIGNING_URL_SECRET_CONTEXT,
  SignatureConnectionCredentials,
} from './signature-connection-credentials.js';
import { SignatureConnectionHealthService } from './signature-connection-health.service.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import {
  SIGNATURE_PROVIDER,
  SignatureProviderError,
  type SignatureFolderObservation,
  type SignatureProviderConnection,
  type SignatureProviderPort,
} from './signature-provider.port.js';
import {
  dispatchBackoffSeconds,
  dispatchExhausted,
} from './signature-status.js';
import { SignatureTelemetry } from './signature-telemetry.js';
import {
  SignatureSubjectHandlerRegistry,
  type SignatureDocumentPayload,
} from './signature-subject-handler.js';
import {
  SignatureConcurrentChangeError,
  SignatureTransitionService,
} from './signature-transition.service.js';

/** How long one worker holds a request before another may take it over (a crashed worker's claim lapses). */
const DISPATCH_CLAIM_MS = 5 * 60 * 1000;
const PAUSED_RETRY_SECONDS = 600;
/** `document_sha256` of a request whose document did not exist at creation; the dispatch pins the real hash. */
export const PENDING_DOCUMENT_SHA256 = '';

type Failure = { type: string; code: string | null };

/**
 * The `signature-dispatch` worker (ADR-0049 §3.2, §3.3). It never runs inside a user transaction. Before any retry
 * of a call with an unknown outcome it reads the folder first, so a second `PUT` is never sent while the folder
 * exists. `3000` and `3009` are not interpreted: the folder is read and the observed state decides.
 */
@Injectable()
export class SignatureDispatchService {
  private readonly logger = new Logger(SignatureDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly handlers: SignatureSubjectHandlerRegistry,
    private readonly transitions: SignatureTransitionService,
    private readonly tasks: SignatureDispatchTaskService,
    private readonly health: SignatureConnectionHealthService,
    private readonly telemetry: SignatureTelemetry,
  ) {}

  async dispatch(signatureRequestId: string, tenantId: string): Promise<void> {
    const now = new Date();
    const claimed = await this.claim(signatureRequestId, tenantId, now);
    if (!claimed) return;
    try {
      await this.run(claimed.request, claimed.checkFirst, now);
    } catch (error) {
      if (error instanceof SignatureConcurrentChangeError) return;
      throw error;
    }
  }

  /** PREPARING requests whose task was lost or never queued (Cloud Tasks off, enqueue failed after commit). */
  async requeueStale(tenantId: string, now: Date): Promise<number> {
    const stale = await this.prisma.signatureRequest.findMany({
      where: {
        tenant_id: tenantId,
        status: 'PREPARING',
        next_dispatch_at: { lte: new Date(now.getTime() - 2 * 60 * 1000) },
      },
      select: { id: true },
      orderBy: { next_dispatch_at: 'asc' },
      take: 50,
    });
    for (const { id } of stale) {
      await this.tasks.enqueue({ signatureRequestId: id, tenantId });
    }
    return stale.length;
  }

  private async claim(
    id: string,
    tenantId: string,
    now: Date,
  ): Promise<{ request: SignatureRequest; checkFirst: boolean } | null> {
    const current = await this.prisma.signatureRequest.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!current || current.status !== 'PREPARING') return null;
    if (current.next_dispatch_at && current.next_dispatch_at > now) return null;
    const result = await this.prisma.signatureRequest.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        status: 'PREPARING',
        row_version: current.row_version,
      },
      data: {
        dispatch_attempts: { increment: 1 },
        next_dispatch_at: new Date(now.getTime() + DISPATCH_CLAIM_MS),
        row_version: { increment: 1 },
      },
    });
    if (result.count !== 1) return null;
    const request = await this.prisma.signatureRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    // An earlier attempt may have reached the provider: read before sending again.
    return { request, checkFirst: current.dispatch_attempts > 0 };
  }

  private async run(
    request: SignatureRequest,
    checkFirst: boolean,
    now: Date,
  ): Promise<void> {
    const connection = await this.usableConnection(request, now);
    if (!connection) return;
    const payload = await this.buildPayload(request, connection, now);
    if (!payload) return;
    const creds = await this.credentialsOrRetry(request, connection, now);
    if (!creds) return;
    try {
      if (checkFirst) {
        const existing = await this.lookup(creds, request.external_folder_id);
        if (existing) return await this.adopt(request, existing, now);
      }
      await this.send(request, connection, creds, payload, now);
    } catch (error) {
      if (!(error instanceof SignatureProviderError)) throw error;
      await this.handleProviderError(request, creds, error, now);
      // A refused key pauses the whole connection; the request waits for the health probe (ADR-0049 §5.5).
      await this.health.recordProviderFailure(connection, error, now);
    }
  }

  /** The request's connection, or null after the request was failed (gone, retired, disabled) or delayed (paused). */
  private async usableConnection(
    request: SignatureRequest,
    now: Date,
  ): Promise<AutosignConnection | null> {
    const connection = await this.prisma.autosignConnection.findFirst({
      where: { id: request.connection_id, tenant_id: request.tenant_id },
    });
    if (!connection || connection.retired_at || !connection.enabled) {
      await this.fail(request, now, {
        type: 'CONNECTION_UNAVAILABLE',
        code: null,
      });
      return null;
    }
    if (connection.paused_at) {
      await this.retryLater(request, now, {
        refundAttempt: true,
        delaySeconds: PAUSED_RETRY_SECONDS,
        failure: { type: 'CONNECTION_PAUSED', code: null },
      });
      return null;
    }
    return connection;
  }

  /** The document to send, or null after the request was failed or delayed. Nothing is sent before the checks pass. */
  private async buildPayload(
    request: SignatureRequest,
    connection: AutosignConnection,
    now: Date,
  ): Promise<SignatureDocumentPayload | null> {
    const handler = this.handlers.find(request.kind);
    if (!handler) {
      await this.fail(request, now, { type: 'NO_HANDLER', code: null });
      return null;
    }
    const build = await handler.buildDocument(request);
    if (build.state === 'NOT_READY') {
      await this.retryLater(request, now, {
        failure: { type: 'DOCUMENT_NOT_READY', code: null },
      });
      return null;
    }
    if (build.state === 'FAILED') {
      await this.fail(request, now, { type: build.errorCode, code: null });
      return null;
    }
    const documents = build.payload.documents;
    const totalBytes = documents.reduce((sum, d) => sum + d.file.length, 0);
    const limit = connection.max_total_document_megabytes * 1024 * 1024;
    const actualSha256 = sha256(documents[0]?.file);
    const problem =
      totalBytes > limit
        ? 'DOCUMENT_TOO_LARGE'
        : !(await this.documentHashMatches(request, actualSha256))
          ? 'DOCUMENT_HASH_MISMATCH'
          : null;
    if (problem) {
      await this.fail(request, now, { type: problem, code: null });
      return null;
    }
    return build.payload;
  }

  /**
   * A request created before its document existed (the estimate PDF renders after the send) carries an empty hash:
   * the first build pins the bytes it verified. Any later build must produce the same bytes.
   */
  private async documentHashMatches(
    request: SignatureRequest,
    actualSha256: string,
  ): Promise<boolean> {
    if (request.document_sha256 !== PENDING_DOCUMENT_SHA256) {
      return actualSha256 === request.document_sha256;
    }
    await this.prisma.signatureRequest.updateMany({
      where: {
        id: request.id,
        tenant_id: request.tenant_id,
        document_sha256: PENDING_DOCUMENT_SHA256,
      },
      data: { document_sha256: actualSha256 },
    });
    const pinned = await this.prisma.signatureRequest.findFirst({
      where: { id: request.id, tenant_id: request.tenant_id },
      select: { document_sha256: true },
    });
    return pinned?.document_sha256 === actualSha256;
  }

  private async credentialsOrRetry(
    request: SignatureRequest,
    connection: AutosignConnection,
    now: Date,
  ): Promise<SignatureProviderConnection | null> {
    try {
      return this.credentials.resolve(connection);
    } catch (error) {
      this.logger.error(
        `Signature credentials unavailable: ${errorName(error)}`,
      );
      await this.retryLater(request, now, {
        failure: { type: 'CREDENTIALS_UNAVAILABLE', code: null },
      });
      return null;
    }
  }

  private async send(
    request: SignatureRequest,
    connection: AutosignConnection,
    creds: SignatureProviderConnection,
    payload: Omit<
      Parameters<SignatureProviderPort['createRequest']>[1],
      'folderId'
    >,
    now: Date,
  ): Promise<void> {
    const folder = { ...payload, folderId: request.external_folder_id };
    if (request.channel === 'TABLET') {
      const clientId =
        request.target_client_id ??
        defaultClientId(connection.default_client_id_by_site, request.site_id);
      if (!clientId) {
        return this.fail(request, now, { type: 'CLIENT_UNKNOWN', code: null });
      }
      await this.provider.pushToClient(creds, clientId, folder);
      // The push answers without a body: pin the version from the folder. A failed read leaves the request
      // PREPARING; the next attempt reads the folder first and adopts it.
      let observed: SignatureFolderObservation;
      try {
        observed = await this.provider.fetchStatus(
          creds,
          request.external_folder_id,
        );
      } catch (error) {
        if (!(error instanceof SignatureProviderError)) throw error;
        return this.retryLater(request, now, {
          failure: { type: error.type, code: error.providerCode },
        });
      }
      return this.adopt(request, observed, now, false);
    }
    const created = await this.provider.createRequest(creds, folder);
    if (!created.signingExternalUrl) {
      return this.fail(request, now, {
        type: 'EXTERNAL_LINKS_DISABLED',
        code: null,
      });
    }
    await this.markSent(request, now, {
      versionId: created.versionId,
      adopted: false,
      signingUrl: created.signingExternalUrl,
      queueLink: true,
    });
  }

  private async lookup(
    creds: SignatureProviderConnection,
    folderId: string,
  ): Promise<SignatureFolderObservation | null> {
    try {
      return await this.provider.fetchStatus(creds, folderId);
    } catch (error) {
      if (
        error instanceof SignatureProviderError &&
        error.type === 'NOT_FOUND'
      ) {
        return null;
      }
      throw error;
    }
  }

  private adopt(
    request: SignatureRequest,
    observed: SignatureFolderObservation,
    now: Date,
    adopted = true,
  ): Promise<void> {
    const versionId = observed.version?.id ?? observed.versions[0]?.id;
    if (!versionId) {
      // The folder exists but names no version yet: try again, never send a second PUT.
      return this.retryLater(request, now, {
        failure: { type: 'VERSION_UNKNOWN', code: null },
      });
    }
    return this.markSent(request, now, { versionId, adopted });
  }

  private async markSent(
    request: SignatureRequest,
    now: Date,
    input: {
      versionId: string;
      adopted: boolean;
      signingUrl?: string;
      /** Queue the signing-link email together with the status change (a `LINK_EMAIL` request, first send only). */
      queueLink?: boolean;
    },
  ): Promise<void> {
    const signingUrlEnvelope = input.signingUrl
      ? encryptSecretEnvelope(
          input.signingUrl,
          secretEnvelopeContext(
            SIGNING_URL_SECRET_CONTEXT,
            request.tenant_id,
            request.id,
          ),
          this.credentials.requireKek(),
        )
      : null;
    await this.inTransaction(async (tx) => {
      await this.transitions.markSent(tx, request, {
        versionId: input.versionId,
        at: now,
        adopted: input.adopted,
        signingUrlEnvelope,
      });
      if (
        input.queueLink &&
        input.signingUrl &&
        request.channel === 'LINK_EMAIL'
      ) {
        await this.handlers
          .find(request.kind)
          ?.queueSigningLink?.(tx, request, {
            signingUrl: input.signingUrl,
            reminder: false,
            now,
          });
      }
    });
  }

  private async handleProviderError(
    request: SignatureRequest,
    creds: SignatureProviderConnection,
    error: SignatureProviderError,
    now: Date,
  ): Promise<void> {
    const failure = { type: error.type, code: error.providerCode };
    if (
      error.type === 'ALREADY_SIGNED' ||
      error.type === 'CONCURRENT_MODIFICATION'
    ) {
      return this.readAfterConflict(request, creds, error, now);
    }
    // 5xx, timeout, network, 401/403 and unparsable answers leave the outcome unknown: read, then retry.
    const retry =
      error.retryable ||
      error.type === 'UNAUTHORIZED' ||
      error.type === 'INVALID_RESPONSE';
    return retry
      ? this.retryLater(request, now, { failure })
      : this.fail(request, now, failure);
  }

  /** `3000` and `3009` are not interpreted: the folder decides (ADR-0049 §3.3). */
  private async readAfterConflict(
    request: SignatureRequest,
    creds: SignatureProviderConnection,
    error: SignatureProviderError,
    now: Date,
  ): Promise<void> {
    const failure = { type: error.type, code: error.providerCode };
    let existing: SignatureFolderObservation | null;
    try {
      existing = await this.lookup(creds, request.external_folder_id);
    } catch (lookupError) {
      if (!(lookupError instanceof SignatureProviderError)) throw lookupError;
      return this.retryLater(request, now, { failure });
    }
    if (existing) return this.adopt(request, existing, now);
    return error.type === 'CONCURRENT_MODIFICATION'
      ? this.retryLater(request, now, { failure })
      : this.fail(request, now, {
          type: 'PROVIDER_REJECTED',
          code: error.providerCode,
        });
  }

  /** Reschedules with backoff, or fails after 24 h or 8 attempts. */
  private async retryLater(
    request: SignatureRequest,
    now: Date,
    input: { failure: Failure; refundAttempt?: boolean; delaySeconds?: number },
  ): Promise<void> {
    const exhausted = dispatchExhausted({
      attempts: request.dispatch_attempts,
      createdAt: request.created_at,
      now,
    });
    if (exhausted && !input.refundAttempt) {
      return this.fail(request, now, {
        type: 'PROVIDER_UNAVAILABLE',
        code: input.failure.code,
      });
    }
    const delaySeconds =
      input.delaySeconds ?? dispatchBackoffSeconds(request.dispatch_attempts);
    await this.prisma.signatureRequest.updateMany({
      where: {
        id: request.id,
        tenant_id: request.tenant_id,
        status: 'PREPARING',
      },
      data: {
        next_dispatch_at: new Date(now.getTime() + delaySeconds * 1000),
        last_error_type: input.failure.type,
        last_error_code: input.failure.code,
        ...(input.refundAttempt ? { dispatch_attempts: { decrement: 1 } } : {}),
      },
    });
    await this.tasks.enqueue({
      signatureRequestId: request.id,
      tenantId: request.tenant_id,
      delaySeconds,
    });
  }

  private async fail(
    request: SignatureRequest,
    now: Date,
    failure: Failure,
  ): Promise<void> {
    await this.inTransaction((tx) =>
      this.transitions.transition(tx, request, {
        to: 'FAILED',
        type: 'FAILED',
        at: now,
        details: { errorType: failure.type, errorCode: failure.code },
        data: {
          last_error_type: failure.type,
          last_error_code: failure.code,
        },
      }),
    );
    this.telemetry.metric(
      'dispatch_failures',
      request.connection_id,
      1,
      failure.type,
    );
    if (failure.type === 'PROVIDER_REJECTED') {
      this.telemetry.alert(
        'PROVIDER_REJECTED',
        request.connection_id,
        failure.code ?? undefined,
      );
    }
  }

  private inTransaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(work);
  }
}

function sha256(bytes: Buffer | undefined): string {
  return createHash('sha256')
    .update(bytes ?? Buffer.alloc(0))
    .digest('hex');
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}

function defaultClientId(map: Prisma.JsonValue, siteId: string): string | null {
  if (typeof map !== 'object' || map === null || Array.isArray(map))
    return null;
  const value = (map as Record<string, unknown>)[siteId];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
