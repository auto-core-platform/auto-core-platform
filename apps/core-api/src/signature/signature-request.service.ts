import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  Prisma,
  SignatureRequest,
  SignatureRequestChannel,
  SignatureRequestKind,
} from '@prisma/client';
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
  createdByUserId?: string | null;
};

export type SignatureCancelReason =
  | 'WITHDRAWN'
  | 'REPLACED'
  | 'ESTIMATE_SUPERSEDED'
  | 'ESTIMATE_DECIDED'
  | 'ESTIMATE_EXPIRED'
  | 'TEMPLATE_SUPERSEDED';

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
        workshop_estimate_version_id: input.workshopEstimateVersionId ?? null,
        workshop_order_id: input.workshopOrderId ?? null,
        customer_id: input.customerId,
        privacy_template_version_id: input.privacyTemplateVersionId ?? null,
        channel: input.channel,
        target_client_id: input.targetClientId ?? null,
        recipient_email: input.recipientEmail ?? null,
        status: 'PREPARING',
        external_folder_id: canonicalFolderId(id),
        document_sha256: input.documentSha256,
        client_request_key: input.clientRequestKey ?? null,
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
        createdByUserId: actorUserId,
      });
    });
    await this.enqueueDispatch(created);
    return created;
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
