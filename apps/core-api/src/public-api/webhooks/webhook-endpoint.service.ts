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
  WebhookEndpointListResponseDto,
  WebhookEndpointResponseDto,
  WebhookEndpointWithSecretResponseDto,
  WebhookTestPingResponseDto,
} from './dto/webhook-endpoint.dto.js';
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  generateWebhookSecret,
  resolveWebhookKek,
} from './webhook-secret-envelope.js';
import { WebhookSenderService } from './webhook-sender.service.js';
import { checkWebhookUrl } from './webhook-target-policy.js';

export const WEBHOOK_ENDPOINT_AUDIT_ENTITY_TYPE = 'WebhookEndpoint';
export const WEBHOOK_ENDPOINT_AUDIT_SOURCE = 'webhook-endpoints';
/** How long the previous secret keeps signing and verifying after a rotation. */
export const WEBHOOK_PREVIOUS_SECRET_GRACE_MS = 24 * 60 * 60 * 1000;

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
    return { data: rows.map((row) => toResponse(row, now)) };
  }

  async create(
    dto: CreateWebhookEndpointDto,
    now: Date = new Date(),
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await this.assertWriteEnabled(tenantId);
    const kek = requireKek();
    const target = checkWebhookUrl(dto.url);
    if (!target.ok) {
      throw new BadRequestException({
        code: 'WEBHOOK_URL_NOT_ALLOWED',
        message: 'The webhook URL must be a public HTTPS address.',
      });
    }

    const id = randomUUID();
    const secret = generateWebhookSecret();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.webhookEndpoint.create({
        data: {
          id,
          tenant_id: tenantId,
          name: dto.name.trim(),
          url: target.url.toString(),
          event_types: dto.eventTypes ?? [],
          secret_current_envelope: encryptWebhookSecret(
            secret,
            envelopeContext(tenantId, id),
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

  /** New secret becomes current; the old one stays valid for a grace period so receivers can switch over. */
  async rotate(
    id: string,
    now: Date = new Date(),
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    await this.assertWriteEnabled(tenantId);
    const kek = requireKek();
    const existing = await this.findActive(tenantId, id);

    const secret = generateWebhookSecret();
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data: {
          secret_current_envelope: encryptWebhookSecret(
            secret,
            envelopeContext(tenantId, id),
            kek,
          ),
          secret_previous_envelope: existing.secret_current_envelope,
          previous_secret_expires_at: new Date(
            now.getTime() + WEBHOOK_PREVIOUS_SECRET_GRACE_MS,
          ),
          secret_rotated_at: now,
        },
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
    const { tenantId } = await this.assertManager('api_key.create');
    await this.assertWriteEnabled(tenantId);
    const kek = requireKek();
    const endpoint = await this.findActive(tenantId, id);

    const context = envelopeContext(tenantId, id);
    const envelopes = [endpoint.secret_current_envelope];
    if (previousActive(endpoint, now) && endpoint.secret_previous_envelope) {
      envelopes.push(endpoint.secret_previous_envelope);
    }
    const secrets = envelopes.map((envelope) =>
      decryptWebhookSecret(envelope, context, kek),
    );
    const body = JSON.stringify({
      type: 'webhook.test',
      timestamp: now.toISOString(),
      data: { endpointId: id },
    });

    const result = await this.sender.send(endpoint.url, secrets, body, now);
    return { ...result, delivered: result.outcome === 'DELIVERED' };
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

/** AAD of both envelope layers: a blob copied to another tenant or endpoint no longer decrypts. */
function envelopeContext(tenantId: string, endpointId: string): string {
  return `webhook-endpoint:${tenantId}:${endpointId}`;
}

function requireKek(): Buffer {
  const kek = resolveWebhookKek();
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
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    eventTypes: row.event_types,
    enabled: row.enabled,
    status: row.revoked_at ? 'REVOKED' : 'ACTIVE',
    previousSecretActive: !row.revoked_at && previousActive(row, now),
    createdAt: row.created_at,
    createdByEmail: row.created_by?.email ?? null,
    secretRotatedAt: row.secret_rotated_at,
    revokedAt: row.revoked_at,
  };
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
