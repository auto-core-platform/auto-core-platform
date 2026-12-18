import { Inject, Injectable, Logger } from '@nestjs/common';
import type { WebhookDelivery, WebhookEndpoint } from '@prisma/client';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { WEBHOOK_CLOCK, type WebhookClock } from './webhook-clock.js';
import { buildWebhookDeliveryBody } from './webhook-delivery-body.js';
import {
  decideWebhookAttempt,
  disableReasonOnDeadLetter,
  nextAttemptAt,
  WEBHOOK_AUTO_DISABLE_QUIET_MS,
  WEBHOOK_RETRY_JITTER,
  type WebhookDeadReason,
} from './webhook-delivery.policy.js';
import {
  decryptSecretEnvelope,
  resolveSecretKek,
} from '../../common/crypto/secret-envelope.js';
import { webhookEnvelopeContext } from './webhook-secret.js';
import {
  WebhookSenderService,
  type WebhookSendResult,
} from './webhook-sender.service.js';

/** Deliveries one endpoint may attempt per run. Failures stop the endpoint earlier (head of line). */
export const WEBHOOK_DISPATCH_BATCH_SIZE = 25;
/** A claimed delivery is invisible to other workers for this long if the worker dies mid-send. */
export const WEBHOOK_DISPATCH_LEASE_MS = 2 * 60_000;

/**
 * Sends due `WebhookDelivery` rows (AUT-1157). Per endpoint only the lowest-sequence pending delivery may be
 * attempted, so a failing event holds back later ones and per-tenant event order is kept. Every attempt is
 * recorded; retry, DLQ and auto-disable follow `decideWebhookAttempt`.
 */
@Injectable()
export class WebhookDispatchService {
  private readonly logger = new Logger(WebhookDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly sender: WebhookSenderService,
    @Inject(WEBHOOK_CLOCK) private readonly clock: WebhookClock,
  ) {}

  /** Returns the number of attempts made. */
  dispatchTenant(tenantId: string): Promise<number> {
    return this.requestContext.runAsWorker(
      tenantId,
      () => this.dispatchEndpoints(tenantId),
      { workerId: 'webhook-dispatch' },
    );
  }

  private async dispatchEndpoints(tenantId: string): Promise<number> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { public_api_write_enabled: true },
    });
    const kek = resolveSecretKek();
    if (!tenant?.public_api_write_enabled || !kek) {
      return 0;
    }
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: { tenant_id: tenantId, enabled: true, revoked_at: null },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    let attempts = 0;
    for (const endpoint of endpoints) {
      attempts += await this.dispatchEndpoint(endpoint, kek);
    }
    return attempts;
  }

  private async dispatchEndpoint(
    endpoint: WebhookEndpoint,
    kek: Buffer,
  ): Promise<number> {
    let attempts = 0;
    let stillEnabled = true;
    while (stillEnabled && attempts < WEBHOOK_DISPATCH_BATCH_SIZE) {
      const delivery = await this.claimHead(endpoint);
      if (!delivery) {
        break;
      }
      attempts += 1;
      const outcome = await this.attempt(endpoint, delivery, kek);
      stillEnabled = outcome.continueEndpoint;
    }
    return attempts;
  }

  /** The lowest-sequence pending delivery, claimed with a lease, or null when it is not due or already claimed. */
  private async claimHead(
    endpoint: WebhookEndpoint,
  ): Promise<WebhookDelivery | null> {
    const now = this.clock.now();
    const head = await this.prisma.webhookDelivery.findFirst({
      where: {
        tenant_id: endpoint.tenant_id,
        endpoint_id: endpoint.id,
        status: 'PENDING',
      },
      orderBy: { event_sequence: 'asc' },
    });
    if (!head || head.next_attempt_at > now) {
      return null;
    }
    const claimed = await this.prisma.webhookDelivery.updateMany({
      where: {
        id: head.id,
        tenant_id: head.tenant_id,
        status: 'PENDING',
        attempt_count: head.attempt_count,
        next_attempt_at: head.next_attempt_at,
      },
      data: {
        next_attempt_at: new Date(now.getTime() + WEBHOOK_DISPATCH_LEASE_MS),
      },
    });
    return claimed.count === 1 ? head : null;
  }

  private async attempt(
    endpoint: WebhookEndpoint,
    delivery: WebhookDelivery,
    kek: Buffer,
  ): Promise<{ continueEndpoint: boolean }> {
    const started = Date.now();
    const result = await this.send(endpoint, delivery, kek, this.clock.now());
    // Read again after the send: it can take up to the sender timeout.
    const now = this.clock.now();
    const attemptsMade = delivery.attempt_count + 1;
    const decision = decideWebhookAttempt(
      result,
      attemptsMade,
      (Math.random() * 2 - 1) * WEBHOOK_RETRY_JITTER,
    );
    // Metadata only: bodies are never logged or stored (ADR-0042 section 9).
    this.logger.log(
      `webhook attempt endpoint=${endpoint.id} event=${delivery.domain_event_id} attempt=${attemptsMade} outcome=${result.outcome} status=${result.statusCode ?? 'none'} ms=${Date.now() - started}`,
    );
    const firstAttemptAt = delivery.first_attempt_at ?? now;
    const base = {
      attempt_count: attemptsMade,
      first_attempt_at: firstAttemptAt,
      last_outcome: result.outcome,
      last_status_code: result.statusCode,
    };
    const where = { id: delivery.id, tenant_id: delivery.tenant_id };
    if (decision.kind === 'DELIVERED') {
      await this.prisma.webhookDelivery.updateMany({
        where,
        data: { ...base, status: 'DELIVERED', delivered_at: now },
      });
      return { continueEndpoint: true };
    }
    if (decision.kind === 'RETRY') {
      await this.prisma.webhookDelivery.updateMany({
        where,
        data: {
          ...base,
          next_attempt_at: nextAttemptAt(now, decision.delayMs, firstAttemptAt),
        },
      });
      return { continueEndpoint: false };
    }
    return this.deadLetter(endpoint, where, base, decision.reason, result, now);
  }

  /** Moves the delivery to the DLQ and, per ADR-0042, switches the endpoint off when it has gone quiet. */
  private async deadLetter(
    endpoint: WebhookEndpoint,
    where: { id: string; tenant_id: string },
    base: object,
    reason: WebhookDeadReason,
    result: WebhookSendResult,
    now: Date,
  ): Promise<{ continueEndpoint: boolean }> {
    const recentSuccess = await this.prisma.webhookDelivery.findFirst({
      where: {
        tenant_id: endpoint.tenant_id,
        endpoint_id: endpoint.id,
        status: 'DELIVERED',
        delivered_at: {
          gte: new Date(now.getTime() - WEBHOOK_AUTO_DISABLE_QUIET_MS),
        },
      },
      select: { id: true },
    });
    const disabledReason = disableReasonOnDeadLetter(
      result.statusCode,
      recentSuccess !== null,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.webhookDelivery.updateMany({
        where,
        data: { ...base, status: 'DEAD', dead_at: now, dead_reason: reason },
      });
      if (disabledReason) {
        await tx.webhookEndpoint.updateMany({
          where: { id: endpoint.id, tenant_id: endpoint.tenant_id },
          data: {
            enabled: false,
            disabled_at: now,
            disabled_reason: disabledReason,
          },
        });
      }
    });
    if (disabledReason) {
      this.logger.warn(
        `Webhook endpoint ${endpoint.id} disabled (${disabledReason}, tenant ${endpoint.tenant_id})`,
      );
    }
    return { continueEndpoint: disabledReason === null };
  }

  private async send(
    endpoint: WebhookEndpoint,
    delivery: WebhookDelivery,
    kek: Buffer,
    now: Date,
  ): Promise<WebhookSendResult> {
    const event = await this.prisma.domainEvent.findFirst({
      where: { tenant_id: delivery.tenant_id, id: delivery.domain_event_id },
    });
    if (!event) {
      return { outcome: 'NETWORK_ERROR', statusCode: null };
    }
    const context = webhookEnvelopeContext(endpoint.tenant_id, endpoint.id);
    const envelopes = [endpoint.secret_current_envelope];
    if (
      endpoint.secret_previous_envelope &&
      endpoint.previous_secret_expires_at &&
      endpoint.previous_secret_expires_at > now
    ) {
      envelopes.push(endpoint.secret_previous_envelope);
    }
    let secrets: string[];
    try {
      secrets = envelopes.map((envelope) =>
        decryptSecretEnvelope(envelope, context, kek),
      );
    } catch {
      // A corrupt envelope or a wrong KEK is recorded as a failed attempt, so it ends in the DLQ.
      return { outcome: 'NETWORK_ERROR', statusCode: null };
    }
    return this.sender.send(
      endpoint.url,
      secrets,
      buildWebhookDeliveryBody(event),
      now,
      `msg_${delivery.id}`,
    );
  }
}
