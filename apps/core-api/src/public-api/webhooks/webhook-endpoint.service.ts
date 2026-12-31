import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditLogAction, type WebhookEndpoint } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PermissionId } from '../../permissions/permission-catalogue.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  CreateWebhookEndpointDto,
  RotateWebhookSecretDto,
  ListWebhookDeliveriesQueryDto,
  ReplayWebhookDeliveriesDto,
  WebhookDeliveryListResponseDto,
  WebhookReplayResponseDto,
  WebhookEndpointListResponseDto,
  WebhookEndpointResponseDto,
  WebhookEndpointWithSecretResponseDto,
  WebhookEventTypeListResponseDto,
  WebhookTestPingResponseDto,
} from './dto/webhook-endpoint.dto.js';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  resolveSecretKek,
} from '../../common/crypto/secret-envelope.js';
import {
  generateWebhookSecret,
  webhookEnvelopeContext,
} from './webhook-secret.js';
import {
  WEBHOOK_DISABLED_REASONS,
  webhookEventTypeMatches,
  type WebhookDisabledReason,
} from './webhook-delivery.policy.js';
import {
  WEBHOOK_EVENT_TYPES,
  unknownWebhookEventTypes,
} from './webhook-event-catalog.js';
import { WebhookSenderService } from './webhook-sender.service.js';
import { checkOutboundUrl } from '../../common/net/outbound-target-policy.js';
import { assertHoldsEveryActiveSite } from '../api-keys/tenant-api-key.service.js';

export const WEBHOOK_ENDPOINT_AUDIT_ENTITY_TYPE = 'WebhookEndpoint';
export const WEBHOOK_ENDPOINT_AUDIT_SOURCE = 'webhook-endpoints';
/** How long the previous secret keeps signing and verifying after a rotation. */
export const WEBHOOK_PREVIOUS_SECRET_GRACE_MS = 24 * 60 * 60 * 1000;

/** Events one replay call covers; the response carries `nextFromSequence` for the rest. */
export const REPLAY_MAX_EVENTS = 1000;
/** ADR-0042: replay covers events from the last 30 days. */
export const REPLAY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DELIVERY_PAGE_SIZE = 50;

const DENIED_MESSAGE = 'Only tenant owners and admins can manage webhooks.';
const CREATOR_INCLUDE = { created_by: { select: { email: true } } } as const;

type EndpointRow = WebhookEndpoint & { created_by: { email: string } | null };

/**
 * Webhook endpoints for OWNER and ADMIN sessions. Secrets are envelope-encrypted so they stay recoverable
 * for Standard Webhooks signing; the plaintext leaves this service once, at create and rotate.
 */
@Injectable()
export class WebhookEndpointService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionResolver,
    private readonly sender: WebhookSenderService,
  ) {}

  async list(now: Date = new Date()): Promise<WebhookEndpointListResponseDto> {
    const { tenantId } = await this.assertManager('api_key.read');
    const rows = await this.prisma.webhookEndpoint.findMany({
      where: { tenant_id: tenantId },
      include: CREATOR_INCLUDE,
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    });
    const stats = await this.prisma.webhookDelivery.groupBy({
      by: ['endpoint_id', 'status'],
      where: {
        tenant_id: tenantId,
        status: { in: ['PENDING', 'DELIVERED', 'DEAD'] },
      },
      _count: { _all: true },
      _max: { delivered_at: true },
    });
    return {
      data: rows.map((row) => {
        const own = stats.filter((stat) => stat.endpoint_id === row.id);
        const count = (status: string) =>
          own.find((stat) => stat.status === status)?._count._all ?? 0;
        return {
          ...toResponse(row, now),
          lastDeliveredAt:
            own.find((stat) => stat.status === 'DELIVERED')?._max
              .delivered_at ?? null,
          pendingCount: count('PENDING'),
          deadCount: count('DEAD'),
        };
      }),
    };
  }

  async listEventTypes(): Promise<WebhookEventTypeListResponseDto> {
    await this.assertManager('api_key.read');
    return { data: WEBHOOK_EVENT_TYPES.map((type) => ({ type })) };
  }

  async create(
    dto: CreateWebhookEndpointDto,
    now: Date = new Date(),
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteEnabled(tenantId);
    const kek = requireKek();
    const target = checkOutboundUrl(dto.url);
    if (!target.ok) {
      throw new BadRequestException({
        code: 'WEBHOOK_URL_NOT_ALLOWED',
        message: 'The webhook URL must be a public HTTPS address.',
      });
    }

    const unknown = unknownWebhookEventTypes(dto.eventTypes ?? []);
    if (unknown.length > 0) {
      throw new BadRequestException({
        code: 'WEBHOOK_EVENT_TYPE_UNKNOWN',
        message: 'One or more event types are unknown.',
      });
    }

    const id = randomUUID();
    const secret = generateWebhookSecret();
    const row = await this.prisma.$transaction(async (tx) => {
      const latest = await tx.domainEvent.aggregate({
        where: { tenant_id: tenantId },
        _max: { sequence: true },
      });
      const created = await tx.webhookEndpoint.create({
        data: {
          start_sequence: latest._max.sequence ?? BigInt(0),
          id,
          tenant_id: tenantId,
          name: dto.name.trim(),
          url: target.url.toString(),
          event_types: dto.eventTypes ?? [],
          secret_current_envelope: encryptSecretEnvelope(
            secret,
            webhookEnvelopeContext(tenantId, id),
            kek,
          ),
          created_by_user_id: actorUserId,
        },
        include: CREATOR_INCLUDE,
      });
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.CREATE, {
        after: auditSnapshot(created),
      });
      return created;
    });

    return { ...toResponse(row, now), secret };
  }

  /**
   * New secret becomes current; the old one stays valid for a grace period so receivers can switch over.
   * An endpoint has at most two active secrets: rotating inside the grace period drops the previous one,
   * which the receiver may still use, so it needs `invalidatePreviousSecret`.
   */
  async rotate(
    id: string,
    dto: RotateWebhookSecretDto = {},
    now: Date = new Date(),
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteEnabled(tenantId);
    const kek = requireKek();
    const existing = await this.findActive(tenantId, id);
    if (previousActive(existing, now) && !dto.invalidatePreviousSecret) {
      throw secretLimitReached();
    }

    const secret = generateWebhookSecret();
    const row = await this.prisma.$transaction(async (tx) => {
      // Compare-and-swap: a parallel rotation must not drop a secret this request never saw.
      const swapped = await tx.webhookEndpoint.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          secret_current_envelope: existing.secret_current_envelope,
        },
        data: {
          secret_current_envelope: encryptSecretEnvelope(
            secret,
            webhookEnvelopeContext(tenantId, id),
            kek,
          ),
          secret_previous_envelope: existing.secret_current_envelope,
          previous_secret_expires_at: new Date(
            now.getTime() + WEBHOOK_PREVIOUS_SECRET_GRACE_MS,
          ),
          secret_rotated_at: now,
        },
      });
      if (swapped.count === 0) {
        throw secretLimitReached();
      }
      const updated = await tx.webhookEndpoint.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        include: CREATOR_INCLUDE,
      });
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: {
          secretRotatedAt: existing.secret_rotated_at?.toISOString() ?? null,
        },
        after: { secretRotatedAt: now.toISOString() },
      });
      return updated;
    });

    return { ...toResponse(row, now), secret };
  }

  /** Signs a `webhook.test` payload with every active secret and sends it through the SSRF-safe sender. */
  async testPing(
    id: string,
    now: Date = new Date(),
  ): Promise<WebhookTestPingResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteEnabled(tenantId);
    const kek = requireKek();
    const endpoint = await this.findActive(tenantId, id);

    const context = webhookEnvelopeContext(tenantId, id);
    const envelopes = [endpoint.secret_current_envelope];
    if (previousActive(endpoint, now) && endpoint.secret_previous_envelope) {
      envelopes.push(endpoint.secret_previous_envelope);
    }
    const secrets = envelopes.map((envelope) =>
      decryptSecretEnvelope(envelope, context, kek),
    );
    const body = JSON.stringify({
      type: 'webhook.test',
      timestamp: now.toISOString(),
      data: { endpointId: id },
    });

    const result = await this.sender.send(endpoint.url, secrets, body, now);
    return { ...result, delivered: result.outcome === 'DELIVERED' };
  }

  /** Clears an automatic or manual disable. Pending deliveries resume in sequence order. */
  async enable(
    id: string,
    now: Date = new Date(),
  ): Promise<WebhookEndpointResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteEnabled(tenantId);
    const existing = await this.findActive(tenantId, id);
    if (existing.enabled) {
      return toResponse(existing, now);
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data: {
          enabled: true,
          disabled_reason: null,
          disabled_at: null,
        },
        include: CREATOR_INCLUDE,
      });
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: { enabled: false, disabledReason: existing.disabled_reason },
        after: { enabled: true },
      });
      return updated;
    });
    return toResponse(row, now);
  }

  /** Deliveries of one endpoint, newest event first, in keyset pages on the event sequence. */
  async listDeliveries(
    id: string,
    query: ListWebhookDeliveriesQueryDto,
  ): Promise<WebhookDeliveryListResponseDto> {
    const { tenantId } = await this.assertManager('api_key.read');
    await this.findEndpoint(tenantId, id);
    const limit = query.limit ?? DELIVERY_PAGE_SIZE;
    const rows = await this.prisma.webhookDelivery.findMany({
      where: {
        tenant_id: tenantId,
        endpoint_id: id,
        ...(query.status ? { status: query.status } : {}),
        ...(query.beforeSequence
          ? { event_sequence: { lt: BigInt(query.beforeSequence) } }
          : {}),
      },
      orderBy: { event_sequence: 'desc' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      data: page.map((row) => ({
        id: row.id,
        eventId: row.domain_event_id,
        sequence: row.event_sequence.toString(),
        eventType: row.event_type,
        status: row.status,
        attempts: row.attempt_count,
        nextAttemptAt: row.next_attempt_at,
        lastOutcome: row.last_outcome,
        lastStatusCode: row.last_status_code,
        deadReason: row.dead_reason,
        deliveredAt: row.delivered_at,
      })),
      nextCursor:
        rows.length > limit
          ? page[page.length - 1].event_sequence.toString()
          : null,
    };
  }

  /**
   * Replays events from a sequence for one endpoint. Events without a delivery get one, dead-lettered
   * deliveries are queued again, delivered ones are never touched. The dispatcher sends pending rows in
   * sequence order, so a replay cannot reorder what the endpoint receives.
   */
  async replay(
    id: string,
    dto: ReplayWebhookDeliveriesDto,
    now: Date = new Date(),
  ): Promise<WebhookReplayResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteEnabled(tenantId);
    const endpoint = await this.findActive(tenantId, id);

    const events = await this.prisma.domainEvent.findMany({
      where: {
        tenant_id: tenantId,
        sequence: { gte: BigInt(dto.fromSequence) },
        occurred_at: { gte: new Date(now.getTime() - REPLAY_WINDOW_MS) },
      },
      orderBy: [{ sequence: 'asc' }, { id: 'asc' }],
      take: REPLAY_MAX_EVENTS + 1,
      select: { id: true, sequence: true, event_type: true },
    });
    const window = events.slice(0, REPLAY_MAX_EVENTS);
    const nextFromSequence =
      events.length > REPLAY_MAX_EVENTS
        ? events[REPLAY_MAX_EVENTS].sequence.toString()
        : null;
    const matching = window.filter((event) =>
      webhookEventTypeMatches(endpoint.event_types, event.event_type),
    );

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.webhookDelivery.findMany({
        where: {
          tenant_id: tenantId,
          endpoint_id: id,
          domain_event_id: { in: matching.map((event) => event.id) },
        },
        select: { domain_event_id: true, status: true },
      });
      const byEvent = new Map(
        existing.map((row) => [row.domain_event_id, row.status]),
      );
      const missing = matching.filter((event) => !byEvent.has(event.id));
      const deadIds = matching
        .filter((event) => byEvent.get(event.id) === 'DEAD')
        .map((event) => event.id);
      await tx.webhookDelivery.createMany({
        data: missing.map((event) => ({
          tenant_id: tenantId,
          endpoint_id: id,
          domain_event_id: event.id,
          event_sequence: event.sequence,
          event_type: event.event_type,
          next_attempt_at: now,
        })),
        skipDuplicates: true,
      });
      const requeued = await tx.webhookDelivery.updateMany({
        where: {
          tenant_id: tenantId,
          endpoint_id: id,
          status: 'DEAD',
          domain_event_id: { in: deadIds },
        },
        data: {
          status: 'PENDING',
          attempt_count: 0,
          first_attempt_at: null,
          next_attempt_at: now,
          dead_at: null,
          dead_reason: null,
        },
      });
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        after: {
          replayFromSequence: dto.fromSequence,
          created: missing.length,
          requeued: requeued.count,
        },
      });
      return {
        created: missing.length,
        requeued: requeued.count,
        alreadyDelivered: [...byEvent.values()].filter(
          (status) => status === 'DELIVERED',
        ).length,
        nextFromSequence,
      };
    });
  }

  /** Idempotent. A revoked endpoint is disabled and can no longer be rotated or pinged. */
  async revoke(
    id: string,
    now: Date = new Date(),
  ): Promise<WebhookEndpointResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.revoke');
    const existing = await this.findEndpoint(tenantId, id);
    if (existing.revoked_at) {
      return toResponse(existing, now);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data: {
          revoked_at: now,
          revoked_by_user_id: actorUserId,
          enabled: false,
        },
        include: CREATOR_INCLUDE,
      });
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: { revokedAt: null },
        after: { revokedAt: now.toISOString() },
      });
      return updated;
    });
    return toResponse(row, now);
  }

  private async findEndpoint(
    tenantId: string,
    id: string,
  ): Promise<EndpointRow> {
    const row = await this.prisma.webhookEndpoint.findFirst({
      where: { id, tenant_id: tenantId },
      include: CREATOR_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Webhook endpoint not found.');
    }
    return row;
  }

  private async findActive(tenantId: string, id: string): Promise<EndpointRow> {
    const row = await this.findEndpoint(tenantId, id);
    if (row.revoked_at) {
      throw new ConflictException({
        code: 'WEBHOOK_ENDPOINT_REVOKED',
        message: 'This webhook endpoint has been revoked.',
      });
    }
    return row;
  }

  /** Webhooks ship with the `public_api_write` tenant flag (default off): create, rotate and send are denied without it. */
  private async assertWriteEnabled(tenantId: string): Promise<void> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { public_api_write_enabled: true },
    });
    if (!tenant?.public_api_write_enabled) {
      throw new ForbiddenException({
        code: 'PUBLIC_API_WRITE_DISABLED',
        message: 'Public API write access is not enabled for this tenant.',
      });
    }
  }

  private recordAudit(
    tx: Parameters<AuditService['recordTenantMutation']>[1],
    entityId: string,
    actorUserId: string,
    action: AuditLogAction,
    payload: { before?: object; after?: object },
  ) {
    return this.audit.recordTenantMutation(
      {
        entityType: WEBHOOK_ENDPOINT_AUDIT_ENTITY_TYPE,
        entityId,
        action,
        actorUserId,
        source: WEBHOOK_ENDPOINT_AUDIT_SOURCE,
        ...payload,
      },
      tx,
    );
  }

  private async assertManager(
    permission: Extract<PermissionId, `api_key.${string}`>,
  ): Promise<{ tenantId: string; actorUserId: string }> {
    const user = this.tenantContext.getAuthenticatedUser();
    const tenantId = user?.tenantId;
    const access = await this.permissions.resolveUser(user);
    if (!user || !tenantId || !access?.permissions.has(permission)) {
      throw new ForbiddenException(DENIED_MESSAGE);
    }
    const actor = await this.prisma.user.findFirst({
      where: { firebaseUid: user.userId, active_tenant_id: tenantId },
      select: { id: true },
    });
    if (!actor) {
      throw new ForbiddenException(DENIED_MESSAGE);
    }
    return { tenantId, actorUserId: actor.id };
  }
}

function secretLimitReached(): ConflictException {
  return new ConflictException({
    code: 'WEBHOOK_SECRET_LIMIT_REACHED',
    message:
      'Two signing secrets are already active. Confirm that the previous secret may stop working now.',
  });
}

function requireKek(): Buffer {
  const kek = resolveSecretKek();
  if (!kek) {
    throw new ServiceUnavailableException({
      code: 'WEBHOOKS_NOT_CONFIGURED',
      message: 'Webhooks are not configured for this environment.',
    });
  }
  return kek;
}

function previousActive(row: WebhookEndpoint, now: Date): boolean {
  return (
    row.secret_previous_envelope !== null &&
    row.previous_secret_expires_at !== null &&
    row.previous_secret_expires_at > now
  );
}

function toResponse(row: EndpointRow, now: Date): WebhookEndpointResponseDto {
  const previousSecretActive = !row.revoked_at && previousActive(row, now);
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    eventTypes: row.event_types,
    unknownEventTypes: unknownWebhookEventTypes(row.event_types),
    enabled: row.enabled,
    status: row.revoked_at ? 'REVOKED' : 'ACTIVE',
    previousSecretActive,
    previousSecretExpiresAt: previousSecretActive
      ? row.previous_secret_expires_at
      : null,
    createdAt: row.created_at,
    createdByEmail: row.created_by?.email ?? null,
    secretRotatedAt: row.secret_rotated_at,
    revokedAt: row.revoked_at,
    disabledReason: toDisabledReason(row.disabled_reason),
    disabledAt: row.disabled_at,
  };
}

function toDisabledReason(value: string | null): WebhookDisabledReason | null {
  return WEBHOOK_DISABLED_REASONS.find((reason) => reason === value) ?? null;
}

/** Audit payload: identifying fields only, never an envelope or a secret. */
function auditSnapshot(row: WebhookEndpoint) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    eventTypes: row.event_types,
    enabled: row.enabled,
  };
}
