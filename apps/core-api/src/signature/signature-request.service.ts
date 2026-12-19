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
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import {
  canonicalFolderId,
  isTerminalSignatureStatus,
} from './signature-status.js';
import { SignatureTransitionService } from './signature-transition.service.js';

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
};

export type SignatureCancelReason =
  | 'WITHDRAWN'
  | 'REPLACED'
  | 'ESTIMATE_SUPERSEDED'
  | 'ESTIMATE_DECIDED'
  | 'ESTIMATE_EXPIRED'
  | 'TEMPLATE_SUPERSEDED';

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
  ) {}

  /** Inside the caller's transaction (the user's action). Call `enqueueDispatch` after it committed. */
  async createInTx(
    tx: Prisma.TransactionClient,
    input: CreateSignatureRequestInput,
    now = new Date(),
  ): Promise<SignatureRequest> {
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

  async withdraw(
    signatureRequestId: string,
    actorUserId: string,
    tenantId: string,
  ): Promise<SignatureRequest> {
    return this.prisma.$transaction(async (tx) =>
      this.cancelInTx(
        tx,
        await this.load(tx, signatureRequestId, tenantId),
        'WITHDRAWN',
        actorUserId,
      ),
    );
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
  ): Promise<SignatureRequest> {
    const created = await this.prisma.$transaction(async (tx) => {
      const old = await this.load(tx, signatureRequestId, tenantId);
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

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
