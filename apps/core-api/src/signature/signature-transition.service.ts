import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  SignatureRequest,
  SignatureRequestEventType,
  SignatureRequestStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { DOMAIN_EVENT_TYPES } from '../domain-event-store/domain-event.constants.js';
import { buildDomainEventOccurrenceKey } from '../domain-event-store/domain-event.rows.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { isTerminalSignatureStatus } from './signature-status.js';

/** Another writer changed the request first (guarded update on status and row version matched no row). */
export class SignatureConcurrentChangeError extends Error {
  constructor() {
    super('SIGNATURE_REQUEST_CHANGED_CONCURRENTLY');
    this.name = 'SignatureConcurrentChangeError';
  }
}

export type SignatureEventInput = {
  type: SignatureRequestEventType;
  observationKey?: string | null;
  externalStatus?: number | null;
  externalVersionId?: string | null;
  actorUserId?: string | null;
  /** Ids, codes and flags only. Never names, emails, form values or URLs. */
  details?: Prisma.InputJsonObject;
  at: Date;
};

export type SignatureTransitionInput = SignatureEventInput & {
  to: SignatureRequestStatus;
  /** Extra columns written together with the status change. */
  data?: Prisma.SignatureRequestUncheckedUpdateManyInput;
};

/**
 * The only writer of a request's status (ADR-0049 §4): a guarded conditional update on `(id, status, row_version)`,
 * the history event, the `signature_request.status_changed.v1` domain event and the audit row, all in the caller's
 * transaction. Terminal states never change and erase the signing-URL envelope.
 */
@Injectable()
export class SignatureTransitionService {
  constructor(
    private readonly domainEvents: DomainEventStoreService,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  async transition(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    input: SignatureTransitionInput,
  ): Promise<SignatureRequest> {
    if (isTerminalSignatureStatus(request.status)) {
      throw new SignatureConcurrentChangeError();
    }
    const terminal = isTerminalSignatureStatus(input.to);
    const updated = await this.guardedUpdate(tx, request, {
      ...input.data,
      status: input.to,
      ...(terminal
        ? { signing_url_envelope: null, next_dispatch_at: null }
        : {}),
    });
    const eventId = await this.writeEvent(tx, request, {
      ...input,
      fromStatus: request.status,
      toStatus: input.to,
    });
    await this.domainEvents.appendInTx(tx, {
      tenantId: request.tenant_id,
      siteId: request.site_id,
      entityId: request.id,
      eventType: DOMAIN_EVENT_TYPES.signatureRequestStatusChangedV1,
      occurrenceKey: buildDomainEventOccurrenceKey(
        DOMAIN_EVENT_TYPES.signatureRequestStatusChangedV1,
        eventId,
      ),
      occurredAt: input.at,
      traceId: this.requestContext.getTraceId() ?? eventId,
      payload: {
        signature_request_id: request.id,
        kind: request.kind,
        from_status: request.status,
        to_status: input.to,
      },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'SignatureRequest',
        entityId: request.id,
        action: 'UPDATE',
        actorType: input.actorUserId ? 'USER' : 'SYSTEM',
        actorUserId: input.actorUserId ?? null,
        source: 'signature',
        before: { status: request.status },
        after: { status: input.to },
        diff: { status: { from: request.status, to: input.to } },
      },
      tx,
    );
    return updated;
  }

  /**
   * `PREPARING → SENT` with the pinned folder version. `adopted` marks a request that ACP only found already sent
   * (the worker crashed after the provider call, or the pin was read later).
   */
  markSent(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    input: {
      versionId: string;
      at: Date;
      adopted: boolean;
      signingUrlEnvelope?: string | null;
    },
  ): Promise<SignatureRequest> {
    return this.transition(tx, request, {
      to: 'SENT',
      type: 'DISPATCHED',
      at: input.at,
      externalStatus: 0,
      externalVersionId: input.versionId,
      details: { adopted: input.adopted, channel: request.channel },
      data: {
        external_version_id: input.versionId,
        external_status: 0,
        sent_at: input.at,
        next_dispatch_at: null,
        last_error_code: null,
        last_error_type: null,
        ...(input.signingUrlEnvelope
          ? { signing_url_envelope: input.signingUrlEnvelope }
          : {}),
      },
    });
  }

  /** A change without a status change (late signature, integrity alert, evidence). Same guard, same history. */
  async annotate(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    input: SignatureEventInput & {
      data: Prisma.SignatureRequestUncheckedUpdateManyInput;
    },
  ): Promise<SignatureRequest> {
    const updated = await this.guardedUpdate(tx, request, input.data);
    await this.writeEvent(tx, request, {
      ...input,
      fromStatus: null,
      toStatus: null,
    });
    return updated;
  }

  /** History only, for a fact that changes no column (an observation applied without effect, an acknowledgement). */
  async recordEvent(
    tx: Prisma.TransactionClient,
    request: Pick<SignatureRequest, 'id' | 'tenant_id'>,
    input: SignatureEventInput,
  ): Promise<void> {
    await this.writeEvent(tx, request, {
      ...input,
      fromStatus: null,
      toStatus: null,
    });
  }

  private async guardedUpdate(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    data: Prisma.SignatureRequestUncheckedUpdateManyInput,
  ): Promise<SignatureRequest> {
    const result = await tx.signatureRequest.updateMany({
      where: {
        id: request.id,
        tenant_id: request.tenant_id,
        status: request.status,
        row_version: request.row_version,
      },
      data: { ...data, row_version: { increment: 1 } },
    });
    if (result.count !== 1) {
      throw new SignatureConcurrentChangeError();
    }
    return tx.signatureRequest.findFirstOrThrow({
      where: { id: request.id, tenant_id: request.tenant_id },
    });
  }

  private async writeEvent(
    tx: Prisma.TransactionClient,
    request: Pick<SignatureRequest, 'id' | 'tenant_id'>,
    input: SignatureEventInput & {
      fromStatus: SignatureRequestStatus | null;
      toStatus: SignatureRequestStatus | null;
    },
  ): Promise<string> {
    const id = randomUUID();
    await tx.signatureRequestEvent.create({
      data: {
        id,
        tenant_id: request.tenant_id,
        signature_request_id: request.id,
        type: input.type,
        from_status: input.fromStatus,
        to_status: input.toStatus,
        observation_key: input.observationKey ?? null,
        external_status: input.externalStatus ?? null,
        external_version_id: input.externalVersionId ?? null,
        actor_user_id: input.actorUserId ?? null,
        details: input.details ?? {},
        occurred_at: input.at,
      },
    });
    return id;
  }
}
