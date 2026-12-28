import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  SignatureRequest,
  SignatureRequestChannel,
  SignatureRequestKind,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { findErasedCustomerIds } from '../audit/audit-erased-customers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import {
  canonicalFolderId,
  isTerminalSignatureStatus,
} from './signature-status.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import {
  SignatureConcurrentChangeError,
  SignatureTransitionService,
} from './signature-transition.service.js';

export type CreateSignatureRequestInput = {
  tenantId: string;
  siteId: string;
  legalEntityId: string;
  connectionId: string;
  kind: SignatureRequestKind;
  workshopEstimateVersionId?: string;
  workshopOrderId?: string;
  customerId: string;
  privacyTemplateVersionId?: string;
  channel: SignatureRequestChannel;
  targetClientId?: string;
  recipientEmail?: string;
  documentSha256: string;
  clientRequestKey?: string;
  /** The request this one replaces ("Neu senden", "Erneut versuchen"); a request is replaced at most once. */
  replacesRequestId?: string;
  createdByUserId?: string | null;
  /** The subject's retention, copied so the evidence lives as long as the subject (ADR-0049 §7.1). */
  retainUntil?: Date | null;
  legalHold?: boolean;
};

/** Which open requests a subject-side hook cancels (all estimate versions of one estimate, or one version). */
export type OpenRequestScope = {
  tenantId: string;
  workshopEstimateVersionId?: string;
  /** Every version of this estimate except `exceptVersionId`. */
  estimateId?: string;
  /** Every open request of this customer (GDPR erasure). */
  customerId?: string;
  exceptVersionId?: string;
  exceptRequestId?: string;
};

const OPEN_STATUSES = ['PREPARING', 'SENT', 'PARTIALLY_SIGNED'] as const;
const CANCEL_ATTEMPTS = 3;

export type SignatureCancelReason =
  | 'WITHDRAWN'
  | 'REPLACED'
  | 'ESTIMATE_SUPERSEDED'
  | 'ESTIMATE_DECIDED'
  | 'ESTIMATE_EXPIRED'
  | 'TEMPLATE_SUPERSEDED'
  | 'CUSTOMER_ERASED';

/** The optional columns of a new request, `null` where the input leaves them out. */
function optionalLinks(input: CreateSignatureRequestInput) {
  return {
    workshop_estimate_version_id: input.workshopEstimateVersionId ?? null,
    workshop_order_id: input.workshopOrderId ?? null,
    privacy_template_version_id: input.privacyTemplateVersionId ?? null,
    target_client_id: input.targetClientId ?? null,
    recipient_email: input.recipientEmail ?? null,
    client_request_key: input.clientRequestKey ?? null,
    replaces_request_id: input.replacesRequestId ?? null,
  };
}

/**
 * Creates requests in `PREPARING` and moves them through the ACP-only transitions (ADR-0049 §3.2, §4). autosign has
 * no cancel call, so a cancel is ACP's decision alone; a later signature is stored as a late signature.
 */
@Injectable()
export class SignatureRequestService {
  private readonly logger = new Logger(SignatureRequestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: SignatureTransitionService,
    private readonly tasks: SignatureDispatchTaskService,
    private readonly handlers: SignatureSubjectHandlerRegistry,
  ) {}

  /** Inside the caller's transaction (the user's action). Call `enqueueDispatch` after it committed. */
  async createInTx(
    tx: Prisma.TransactionClient,
    input: CreateSignatureRequestInput,
    now = new Date(),
  ): Promise<SignatureRequest> {
    await this.assertCustomerNotErased(tx, input.tenantId, input.customerId);
    await this.handlers.find(input.kind)?.assertMayCreate?.(tx, input);
    const id = randomUUID().toLowerCase();
    const request = await tx.signatureRequest.create({
      data: {
        id,
        tenant_id: input.tenantId,
        site_id: input.siteId,
        legal_entity_id: input.legalEntityId,
        connection_id: input.connectionId,
        kind: input.kind,
        customer_id: input.customerId,
        channel: input.channel,
        ...optionalLinks(input),
        status: 'PREPARING',
        external_folder_id: canonicalFolderId(id),
        document_sha256: input.documentSha256,
        next_dispatch_at: now,
        created_by_user_id: input.createdByUserId ?? null,
        retain_until: input.retainUntil ?? null,
        legal_hold: input.legalHold ?? false,
      },
    });
    await this.transitions.recordEvent(tx, request, {
      type: 'CREATED',
      at: now,
      actorUserId: input.createdByUserId ?? null,
      details: { kind: input.kind, channel: input.channel },
    });
    return request;
  }

  /**
   * A customer erased under GDPR Art. 17 gets no new request (AUT-2818).
   */
  private async assertCustomerNotErased(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customerId: string,
  ): Promise<void> {
    const erased = await findErasedCustomerIds(tx, tenantId, [customerId]);
    if (erased.has(customerId)) {
      throw new ConflictException({
        code: 'SIGNATURE_CUSTOMER_ERASED',
        message: 'No signature request for an erased customer.',
      });
    }
  }

  /** Wakes the dispatch worker. A failed enqueue is not an error: the sync cron re-enqueues a stale PREPARING request. */
  async enqueueDispatch(
    request: Pick<SignatureRequest, 'id' | 'tenant_id'>,
  ): Promise<void> {
    try {
      await this.tasks.enqueue({
        signatureRequestId: request.id,
        tenantId: request.tenant_id,
      });
    } catch (error) {
      this.logger.warn(
        `Signature dispatch not queued, the sync will retry: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  async create(input: CreateSignatureRequestInput): Promise<SignatureRequest> {
    const request = await this.prisma.$transaction((tx) =>
      this.createInTx(tx, input),
    );
    await this.enqueueDispatch(request);
    return request;
  }

  /** Cancels an open request inside the caller's transaction. A terminal request is returned unchanged. */
  async cancelInTx(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    reason: SignatureCancelReason,
    actorUserId: string | null,
    now = new Date(),
  ): Promise<SignatureRequest> {
    if (isTerminalSignatureStatus(request.status)) return request;
    return this.transitions.transition(tx, request, {
      to: 'CANCELLED',
      type: 'CANCELLED',
      at: now,
      actorUserId,
      details: { reason },
      data: { cancel_reason: reason, cancelled_at: now },
    });
  }

  /**
   * Subject-side abort hook (ADR-0049 §4): cancels every open request in `scope` inside the caller's transaction
   * (a newer version was sent, another channel decided). A request that a worker changed in the meantime is read
   * again, so the user's action does not fail for it. Returns the cancelled requests.
   */
  async cancelOpenInTx(
    tx: Prisma.TransactionClient,
    scope: OpenRequestScope,
    reason: SignatureCancelReason,
    actorUserId: string | null,
    now = new Date(),
  ): Promise<SignatureRequest[]> {
    const open = await tx.signatureRequest.findMany({
      where: openRequestWhere(scope),
      orderBy: { created_at: 'asc' },
    });
    const cancelled: SignatureRequest[] = [];
    for (const request of open) {
      const done = await this.cancelWithRetry(
        tx,
        request,
        reason,
        actorUserId,
        now,
      );
      if (done) cancelled.push(done);
    }
    return cancelled;
  }

  private async cancelWithRetry(
    tx: Prisma.TransactionClient,
    first: SignatureRequest,
    reason: SignatureCancelReason,
    actorUserId: string | null,
    now: Date,
  ): Promise<SignatureRequest | null> {
    let current: SignatureRequest | null = first;
    for (let attempt = 0; attempt < CANCEL_ATTEMPTS && current; attempt += 1) {
      try {
        return await this.cancelInTx(tx, current, reason, actorUserId, now);
      } catch (error) {
        if (!(error instanceof SignatureConcurrentChangeError)) throw error;
        current = await tx.signatureRequest.findFirst({
          where: { id: first.id, tenant_id: first.tenant_id },
        });
        if (current && isTerminalSignatureStatus(current.status)) return null;
      }
    }
    throw new ConflictException({
      code: 'SIGNATURE_REQUEST_BUSY',
      message: 'The signature request is being processed. Try again.',
    });
  }

  async withdraw(
    signatureRequestId: string,
    actorUserId: string,
    tenantId: string,
    authorize: (request: SignatureRequest) => void = () => undefined,
  ): Promise<SignatureRequest> {
    return this.prisma.$transaction(async (tx) => {
      const request = await this.load(tx, signatureRequestId, tenantId);
      authorize(request);
      return this.cancelWithRetry(
        tx,
        request,
        'WITHDRAWN',
        actorUserId,
        new Date(),
      ).then((cancelled) => cancelled ?? request);
    });
  }

  /** "Neu senden": the old request is cancelled and a new one (new folder) is created in one transaction. */
  async replace(
    signatureRequestId: string,
    actorUserId: string,
    tenantId: string,
    overrides: Partial<
      Pick<
        CreateSignatureRequestInput,
        'channel' | 'targetClientId' | 'recipientEmail' | 'clientRequestKey'
      >
    > = {},
    authorize: (request: SignatureRequest) => void = () => undefined,
  ): Promise<SignatureRequest> {
    const created = await this.prisma.$transaction(async (tx) => {
      const old = await this.load(tx, signatureRequestId, tenantId);
      authorize(old);
      if (old.status === 'SIGNED') {
        throw new ConflictException({
          code: 'SIGNATURE_REQUEST_SIGNED',
          message: 'A signed request cannot be sent again.',
        });
      }
      await this.cancelInTx(tx, old, 'REPLACED', actorUserId);
      return this.createInTx(tx, {
        tenantId,
        siteId: old.site_id,
        legalEntityId: old.legal_entity_id,
        connectionId: old.connection_id,
        kind: old.kind,
        workshopEstimateVersionId:
          old.workshop_estimate_version_id ?? undefined,
        workshopOrderId: old.workshop_order_id ?? undefined,
        customerId: old.customer_id,
        privacyTemplateVersionId: old.privacy_template_version_id ?? undefined,
        channel: overrides.channel ?? old.channel,
        targetClientId:
          overrides.targetClientId ?? old.target_client_id ?? undefined,
        recipientEmail:
          overrides.recipientEmail ?? old.recipient_email ?? undefined,
        documentSha256: old.document_sha256,
        clientRequestKey: overrides.clientRequestKey,
        replacesRequestId: old.id,
        createdByUserId: actorUserId,
        retainUntil: old.retain_until,
        legalHold: old.legal_hold,
      });
    });
    await this.enqueueDispatch(created);
    return created;
  }

  /**
   * "Erneut versuchen" for a `FAILED` request of one connection: a new request replaces it (new folder), the old one
   * stays `FAILED`. A request is replaced at most once; a second call returns the first replacement.
   */
  async retryFailed(
    signatureRequestId: string,
    connectionId: string,
    actorUserId: string,
    tenantId: string,
    clientRequestKey?: string,
  ): Promise<SignatureRequest> {
    const old = await this.prisma.signatureRequest.findFirst({
      where: {
        id: signatureRequestId,
        tenant_id: tenantId,
        connection_id: connectionId,
      },
    });
    if (!old) throw new NotFoundException('Signature request not found');
    if (old.status !== 'FAILED') {
      throw new ConflictException({
        code: 'SIGNATURE_REQUEST_NOT_FAILED',
        message: 'Only a failed request can be retried.',
      });
    }
    const existing = await this.findReplacement(old);
    if (existing) return existing;
    try {
      return await this.replace(old.id, actorUserId, tenantId, {
        clientRequestKey,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A concurrent click replaced it first (unique `replaces_request_id`): that request is the answer.
      const winner = await this.findReplacement(old);
      if (winner) return winner;
      throw error;
    }
  }

  private findReplacement(
    old: SignatureRequest,
  ): Promise<SignatureRequest | null> {
    return this.prisma.signatureRequest.findFirst({
      where: { tenant_id: old.tenant_id, replaces_request_id: old.id },
    });
  }

  private async load(
    tx: Prisma.TransactionClient,
    id: string,
    tenantId: string,
  ): Promise<SignatureRequest> {
    const request = await tx.signatureRequest.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!request) throw new NotFoundException('Signature request not found');
    return request;
  }
}

function openRequestWhere(
  scope: OpenRequestScope,
): Prisma.SignatureRequestWhereInput {
  return {
    tenant_id: scope.tenantId,
    status: { in: [...OPEN_STATUSES] },
    ...(scope.customerId ? { customer_id: scope.customerId } : {}),
    ...(scope.exceptRequestId ? { id: { not: scope.exceptRequestId } } : {}),
    ...(scope.workshopEstimateVersionId
      ? { workshop_estimate_version_id: scope.workshopEstimateVersionId }
      : {}),
    ...(scope.estimateId
      ? {
          workshop_estimate_version: {
            estimate_id: scope.estimateId,
            ...(scope.exceptVersionId
              ? { id: { not: scope.exceptVersionId } }
              : {}),
          },
        }
      : {}),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
